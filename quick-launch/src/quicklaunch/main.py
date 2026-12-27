"""Main application entrypoint and CLI dispatcher for QuickLaunch."""

import argparse
import logging
import os
import signal
import sys
from pathlib import Path
from typing import Optional

import gi
gi.require_version("Gtk", "3.0")
from gi.repository import GLib, Gtk

from quicklaunch.config import ConfigManager
from quicklaunch.constants import (
    APP_NAME,
    APP_TITLE,
    CONFIG_FILE,
    VERSION,
    detect_session_type,
    ensure_directories,
)
from quicklaunch.executor import ExecutionEngine
from quicklaunch.frecency import FrecencyStore
from quicklaunch.hotkey.manager import HotkeyManager
from quicklaunch.hotkey.wayland import setup_gnome_shortcut
from quicklaunch.ipc import IPCServer, send_ipc_command
from quicklaunch.matcher import FuzzyMatcher
from quicklaunch.models import LauncherItem
from quicklaunch.sources.applications import ApplicationsSource
from quicklaunch.sources.commands import CommandsSource
from quicklaunch.sources.projects import ProjectsSource
from quicklaunch.sources.registry import SourceRegistry
from quicklaunch.sources.vscode import VSCodeSource
from quicklaunch.ui.window import LauncherWindow

logger = logging.getLogger("quicklaunch")


class QuickLaunchApp:
    """Core application coordinator holding state, UI, and background workers."""

    def __init__(self, config_path: Optional[Path] = None) -> None:
        ensure_directories()

        # 1. Configuration manager
        self.config_mgr = ConfigManager(config_path=config_path, enable_watcher=True)
        self.config = self.config_mgr.raw_data

        # 2. Frecency store
        half_life = float(self.config_mgr.get("frecency.half_life_days", 14.0))
        self.frecency_store = FrecencyStore(half_life_days=half_life)

        # 3. Matcher & Execution engine
        frec_weight = float(self.config_mgr.get("frecency.weight", 0.25))
        frec_enabled = bool(self.config_mgr.get("frecency.enabled", True))
        active_frec_store = self.frecency_store if frec_enabled else None
        self.matcher = FuzzyMatcher(frecency_store=active_frec_store, frecency_weight=frec_weight)
        self.executor = ExecutionEngine(frecency_store=active_frec_store)

        # 4. Source Plugins & Registry
        self.registry = SourceRegistry()
        self._init_sources()

        # 5. UI Window
        self.window = LauncherWindow(
            registry=self.registry,
            matcher=self.matcher,
            executor=self.executor,
            config=self.config,
        )

        # 6. IPC Server
        self.ipc_server = IPCServer(command_handler=self._handle_ipc_command)

        # 7. Hotkey Manager
        hotkey_binding = self.config_mgr.get("hotkey.binding", "Ctrl+Alt+Space")
        self.hotkey_mgr = HotkeyManager(
            binding=hotkey_binding,
            on_toggle_callback=self._on_hotkey_triggered,
        )

        # 8. Register config reload listener
        self.config_mgr.register_reload_callback(self._on_config_reloaded)

    def _init_sources(self) -> None:
        """Register configured source plugins."""
        sources_cfg = self.config.get("sources", {})

        # Applications source
        app_cfg = sources_cfg.get("applications", {})
        if app_cfg.get("enabled", True):
            self.registry.register(ApplicationsSource(app_cfg))

        # Projects source
        proj_cfg = sources_cfg.get("projects", {})
        if proj_cfg.get("enabled", True):
            self.registry.register(ProjectsSource(proj_cfg))

        # VS Code source
        vsc_cfg = sources_cfg.get("vscode", {})
        if vsc_cfg.get("enabled", True):
            self.registry.register(VSCodeSource(vsc_cfg))

        # Saved commands source
        cmd_cfg = sources_cfg.get("commands", {})
        if cmd_cfg.get("enabled", True):
            self.registry.register(CommandsSource(cmd_cfg))

    def _on_hotkey_triggered(self) -> None:
        """Global hotkey callback (run on GTK thread)."""
        GLib.idle_add(self.window.toggle)

    def _handle_ipc_command(self, cmd: str) -> str:
        """Handle incoming IPC message from another CLI process."""
        cmd = cmd.strip().lower()

        if cmd == "toggle":
            GLib.idle_add(self.window.toggle)
            return "toggled"
        elif cmd == "show":
            GLib.idle_add(self.window.show_launcher)
            return "shown"
        elif cmd == "hide":
            GLib.idle_add(self.window.hide_launcher)
            return "hidden"
        elif cmd == "reload":
            GLib.idle_add(self.reload)
            return "reloading"
        elif cmd == "status":
            items = self.registry.get_all_items()
            return f"running; items={len(items)}; session={detect_session_type()}"
        elif cmd == "quit":
            GLib.idle_add(self.shutdown)
            return "quitting"

        return "unknown_command"

    def _on_config_reloaded(self, new_config: dict) -> None:
        """Handle live hot-reload from file watcher."""
        logger.info("Hot-reloading QuickLaunch configuration and sources...")
        self.config = new_config
        self.registry.notify_config_reload(new_config)
        GLib.idle_add(self.window.perform_search, "")

    def reload(self) -> None:
        """Explicit reload trigger."""
        self.config = self.config_mgr.load()
        self._on_config_reloaded(self.config)

    def run(self) -> int:
        """Start background services and the GTK main loop."""
        # Start IPC server
        if not self.ipc_server.start():
            print("QuickLaunch daemon is already running.", file=sys.stderr)
            return 1

        # Start hotkey manager
        self.hotkey_mgr.start()

        # Handle system shutdown signals gracefully
        signal.signal(signal.SIGINT, lambda *_: self.shutdown())
        signal.signal(signal.SIGTERM, lambda *_: self.shutdown())

        logger.info("QuickLaunch daemon started. Running GTK main loop.")
        try:
            Gtk.main()
        except KeyboardInterrupt:
            self.shutdown()

        return 0

    def shutdown(self) -> None:
        """Clean up and exit application."""
        logger.info("Shutting down QuickLaunch daemon...")
        try:
            self.hotkey_mgr.stop()
        except Exception:
            pass

        try:
            self.ipc_server.stop()
        except Exception:
            pass

        try:
            self.config_mgr.shutdown()
        except Exception:
            pass

        try:
            self.registry.shutdown_all()
        except Exception:
            pass

        if Gtk.main_level() > 0:
            Gtk.main_quit()


def cli_main() -> int:
    """Parse CLI arguments and dispatch commands."""
    parser = argparse.ArgumentParser(
        prog="quicklaunch",
        description="Advanced Quick Launcher for Ubuntu (Raycast/Alfred spirit)",
    )
    parser.add_argument("-v", "--version", action="version", version=f"%(prog)s {VERSION}")
    parser.add_argument("--debug", action="store_true", help="Enable verbose debug logging")

    subparsers = parser.add_subparsers(dest="command", help="Command to run")

    # daemon command
    subparsers.add_parser("daemon", help="Run the QuickLaunch daemon in background")

    # toggle command
    subparsers.add_parser("toggle", help="Toggle the popup window (default)")

    # show / hide
    subparsers.add_parser("show", help="Show the launcher window")
    subparsers.add_parser("hide", help="Hide the launcher window")

    # reload
    subparsers.add_parser("reload", help="Hot-reload configuration and re-index sources")

    # status
    subparsers.add_parser("status", help="Check daemon status and indexed items count")

    # quit
    subparsers.add_parser("quit", help="Stop running QuickLaunch daemon")

    # setup-hotkey
    subparsers.add_parser("setup-hotkey", help="Auto-configure GNOME custom shortcut (Wayland/GNOME)")

    # config
    subparsers.add_parser("config", help="Print path or open config.yaml")

    args = parser.parse_args()

    # Configure logging
    log_level = logging.DEBUG if args.debug else logging.INFO
    logging.basicConfig(
        level=log_level,
        format="%(asctime)s [%(levelname)s] (%(name)s) %(message)s",
        datefmt="%H:%M:%S",
    )

    cmd = args.command or "toggle"

    # 1. Check commands that don't need the daemon
    if cmd == "setup-hotkey":
        print("Configuring GNOME custom shortcut for QuickLaunch...")
        success, message = setup_gnome_shortcut()
        print(message)
        return 0 if success else 1

    if cmd == "config":
        ensure_directories()
        print(f"Config file path: {CONFIG_FILE}")
        editor = os.environ.get("EDITOR", "xdg-open")
        os.system(f"{editor} '{CONFIG_FILE}'")
        return 0

    # 2. If command is 'daemon', start the daemon directly
    if cmd == "daemon":
        app = QuickLaunchApp()
        return app.run()

    # 3. For control commands (toggle, show, hide, reload, status, quit):
    # Try sending to running daemon via IPC
    ipc_res = send_ipc_command(cmd)
    if ipc_res is not None:
        if cmd == "status":
            print(f"QuickLaunch daemon: {ipc_res}")
        elif cmd == "toggle":
            pass  # Silent instant toggle
        else:
            print(f"Response: {ipc_res}")
        return 0

    # 4. If daemon is not running:
    if cmd in ("toggle", "show"):
        # Launch standalone window and start daemon
        print("QuickLaunch daemon not running. Starting standalone instance...")
        app = QuickLaunchApp()
        # Show window immediately on startup
        GLib.idle_add(app.window.show_launcher)
        return app.run()
    else:
        print(f"QuickLaunch daemon is not running (command '{cmd}' failed to connect).", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(cli_main())
