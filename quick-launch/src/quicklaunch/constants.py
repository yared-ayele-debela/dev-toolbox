"""Constants, default paths, and system session detection for QuickLaunch."""

import os
import sys
from pathlib import Path

APP_NAME = "quicklaunch"
APP_TITLE = "QuickLaunch"
VERSION = "0.1.0"
APP_ID = "com.github.quicklaunch"

# XDG Base Directory specification paths
CONFIG_DIR = Path(os.environ.get("XDG_CONFIG_HOME", Path.home() / ".config")) / APP_NAME
CONFIG_FILE = CONFIG_DIR / "config.yaml"

DATA_DIR = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share")) / APP_NAME
FRECENCY_FILE = DATA_DIR / "frecency.json"

RUNTIME_DIR = Path(os.environ.get("XDG_RUNTIME_DIR", f"/tmp/run-{os.getuid()}"))
SOCKET_DIR = RUNTIME_DIR / APP_NAME if RUNTIME_DIR.exists() else Path.home() / ".cache" / APP_NAME
SOCKET_FILE = SOCKET_DIR / "quicklaunch.sock"

# Default configuration template (YAML format)
DEFAULT_CONFIG_YAML = """# QuickLaunch Configuration File
# Documentation and settings for the quick launcher

version: 1

# Hotkey settings
hotkey:
  # Key combination: default is Ctrl+Alt+Space
  # Supported format: <Control><Alt>space or Ctrl+Alt+Space
  binding: "Ctrl+Alt+Space"

  # Action to perform on hotkey trigger
  action: "toggle"

# Window appearance and behavior
ui:
  width: 680
  max_height: 480
  max_results: 9
  placeholder: "Search projects, workspaces, commands... (Esc to close)"
  show_icons: true
  show_badges: true
  hide_on_focus_lost: true
  center_on_screen: true
  theme: "dark"

# Frecency ranking configuration
frecency:
  enabled: true
  # Weight of frecency in final ranking (0.0 to 1.0, where 0.0 is pure fuzzy match)
  weight: 0.25
  # Half-life decay in days for usage history
  half_life_days: 14.0

# Search sources configuration
sources:
  # 1. Desktop Applications
  applications:
    enabled: true
    app_dirs:
      - "~/.local/share/applications"
      - "/usr/share/applications"
      - "/usr/local/share/applications"
      - "/var/lib/snapd/desktop/applications"
      - "/var/lib/flatpak/exports/share/applications"
      - "~/.local/share/flatpak/exports/share/applications"

  # 2. Project Folders Scanner
  projects:
    enabled: true
    # Root directories to scan for projects
    root_dirs:
      - "~/Projects"
      - "~/Desktop/Projects"
      - "~/dev"
      - "~/Documents"
    # Max folder depth to traverse (1 or 2 recommended for fast scanning)
    max_depth: 2
    # Marker files or folders that identify a directory as a project
    project_markers:
      - ".git"
      - "package.json"
      - "pyproject.toml"
      - "Cargo.toml"
      - "go.mod"
      - "composer.json"
      - "pom.xml"
      - "Makefile"
      - "CMakeLists.txt"
    # Directories to ignore during traversal
    ignore_patterns:
      - "node_modules"
      - ".git"
      - "venv"
      - ".venv"
      - "env"
      - "__pycache__"
      - "target"
      - "dist"
      - "build"
      - ".cache"
      - ".idea"
      - ".vscode"
    # Cache refresh interval in minutes (0 to disable periodic rescans)
    refresh_interval_minutes: 10
    # Enable file system watcher (watchdog / inotify) if available
    watch_filesystem: true

  # 2. VS Code Workspaces Scanner
  vscode:
    enabled: true
    # Detect recent workspaces from VS Code's storage.json and workspaceStorage
    storage_paths:
      - "~/.config/Code/User/globalStorage/storage.json"
      - "~/.config/Code/User/workspaceStorage"
      - "~/.config/VSCodium/User/globalStorage/storage.json"
      - "~/.config/Cursor/User/globalStorage/storage.json"
    # Refresh interval in minutes
    refresh_interval_minutes: 5

  # 3. Saved Terminal & Background Commands
  commands:
    enabled: true
    items:
      - name: "System Update"
        command: "sudo apt update && sudo apt upgrade -y"
        run_in_terminal: true
        description: "Update package lists and upgrade all system packages"
        tags: ["system", "apt", "update"]

      - name: "Disk Usage Analyzer (NCurses)"
        command: "ncdu ~"
        run_in_terminal: true
        description: "Inspect disk usage in home directory"
        tags: ["disk", "storage", "system"]

      - name: "Docker Status"
        command: "docker ps -a"
        run_in_terminal: true
        description: "List all running and stopped Docker containers"
        tags: ["docker", "containers"]

      - name: "Git Status in Tools"
        command: "git status"
        working_dir: "~/Desktop/Projects/SideProjects/Tools"
        run_in_terminal: true
        description: "Check git status in Tools project repository"
        tags: ["git", "tools"]

      - name: "System Monitor"
        command: "gnome-system-monitor"
        run_in_terminal: false
        description: "Launch GNOME graphical system monitor"
        tags: ["system", "monitor", "cpu"]
"""


def detect_session_type() -> str:
    """Detect the current display server session type ($XDG_SESSION_TYPE).

    Returns:
        'wayland', 'x11', or 'unknown'
    """
    session = os.environ.get("XDG_SESSION_TYPE", "").strip().lower()
    if session in ("wayland", "x11"):
        return session

    # Fallback checks
    if os.environ.get("WAYLAND_DISPLAY"):
        return "wayland"
    if os.environ.get("DISPLAY"):
        return "x11"

    return "unknown"


def ensure_directories() -> None:
    """Ensure that config, data, and runtime socket directories exist."""
    CONFIG_DIR.mkdir(parents=True, exist_ok=True)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SOCKET_DIR.mkdir(parents=True, exist_ok=True)
