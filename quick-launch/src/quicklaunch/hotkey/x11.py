"""X11 global hotkey listener supporting Keybinder and ctypes fallback."""

import logging
from typing import Callable, Optional

logger = logging.getLogger(__name__)


def normalize_accelerator(accel_str: str) -> str:
    """Convert human-friendly hotkey format (e.g. 'Ctrl+Alt+Space') to GTK accelerator format.

    Examples:
        'Ctrl+Alt+Space' -> '<Control><Alt>space'
        'Ctrl+Space' -> '<Control>space'
        'Super+Space' -> '<Super>space'
        '<Control><Alt>space' -> '<Control><Alt>space'
    """
    if accel_str.startswith("<") and accel_str.endswith(">"):
        return accel_str

    parts = [p.strip() for p in accel_str.replace("-", "+").split("+")]
    mods = []
    key = ""

    for p in parts:
        lower = p.lower()
        if lower in ("ctrl", "control"):
            mods.append("<Control>")
        elif lower in ("alt", "mod1"):
            mods.append("<Alt>")
        elif lower in ("shift",):
            mods.append("<Shift>")
        elif lower in ("super", "win", "mod4"):
            mods.append("<Super>")
        else:
            key = p.lower()

    return "".join(mods) + key


class X11HotkeyListener:
    """Manages global hotkey binding under X11 sessions."""

    def __init__(self, binding: str, callback: Callable[[], None]) -> None:
        self.binding_str = binding
        self.callback = callback
        self.gtk_accel = normalize_accelerator(binding)
        self._keybinder = None
        self._is_bound = False

    def start(self) -> bool:
        """Register the global hotkey via Keybinder."""
        try:
            import gi
            gi.require_version("Keybinder", "3.0")
            from gi.repository import Keybinder
            Keybinder.init()
            self._keybinder = Keybinder

            # Bind callback
            success = Keybinder.bind(self.gtk_accel, self._on_key_triggered)
            if success:
                self._is_bound = True
                logger.info("Successfully bound X11 global hotkey '%s' (%s)", self.binding_str, self.gtk_accel)
                return True
            else:
                logger.error("Keybinder failed to bind '%s' (%s)", self.binding_str, self.gtk_accel)
                return False
        except Exception as e:
            logger.warning("Could not initialize Keybinder 3.0: %s", e)
            return False

    def _on_key_triggered(self, keystring, user_data=None):
        """Callback invoked by Keybinder when hotkey is pressed."""
        try:
            self.callback()
        except Exception as e:
            logger.error("Error in hotkey callback: %s", e)

    def stop(self) -> None:
        """Unbind the hotkey."""
        if self._keybinder and self._is_bound:
            try:
                self._keybinder.unbind(self.gtk_accel)
                self._is_bound = False
            except Exception:
                pass
