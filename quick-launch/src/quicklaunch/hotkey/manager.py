"""Hotkey manager orchestrating session detection, X11 listener, and Wayland helpers."""

import logging
from typing import Callable, Optional

from quicklaunch.constants import detect_session_type
from quicklaunch.hotkey.wayland import is_gnome_available, setup_gnome_shortcut
from quicklaunch.hotkey.x11 import X11HotkeyListener

logger = logging.getLogger(__name__)


class HotkeyManager:
    """Coordinates global hotkey handling across X11 and Wayland sessions."""

    def __init__(self, binding: str, on_toggle_callback: Callable[[], None]) -> None:
        self.binding = binding
        self.on_toggle_callback = on_toggle_callback
        self.session_type = detect_session_type()
        self._x11_listener: Optional[X11HotkeyListener] = None

    def start(self) -> None:
        """Initialize and start session-appropriate hotkey listener."""
        logger.info("Detected graphical session type: %s", self.session_type)

        if self.session_type == "x11":
            self._x11_listener = X11HotkeyListener(self.binding, self.on_toggle_callback)
            started = self._x11_listener.start()
            if not started:
                logger.warning(
                    "X11 global hotkey listener could not bind '%s'. "
                    "You can still trigger the launcher using 'quicklaunch toggle'.",
                    self.binding,
                )
        elif self.session_type == "wayland":
            logger.info(
                "Running in Wayland session. Global hotkeys in Wayland are managed by the compositor "
                "(e.g., GNOME Custom Shortcuts). The daemon listens for 'quicklaunch toggle' over IPC."
            )
            if is_gnome_available():
                logger.info("GNOME desktop detected. Run 'quicklaunch setup-hotkey' to auto-register custom shortcut.")
        else:
            logger.warning("Unknown session type. Daemon will listen for IPC commands ('quicklaunch toggle').")

    def stop(self) -> None:
        """Stop any active hotkey listeners."""
        if self._x11_listener:
            self._x11_listener.stop()
            self._x11_listener = None
