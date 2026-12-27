"""Wayland GNOME custom-shortcut configuration and management."""

import ast
import logging
import shutil
import subprocess
from typing import Optional, Tuple

logger = logging.getLogger(__name__)

GNOME_MEDIA_KEYS = "org.gnome.settings-daemon.plugins.media-keys"
CUSTOM_BINDINGS_KEY = "custom-keybindings"
QUICKLAUNCH_PATH = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/quicklaunch/"


def to_gnome_binding(binding: str) -> str:
    """Convert human hotkey string to GNOME gsettings accelerator format.

    Examples:
        'Ctrl+Alt+Space' -> '<Primary><Alt>space'
        'Super+Space' -> '<Super>space'
    """
    parts = [p.strip() for p in binding.replace("-", "+").split("+")]
    mods = []
    key = ""

    for p in parts:
        lower = p.lower()
        if lower in ("ctrl", "control"):
            mods.append("<Primary>")
        elif lower in ("alt", "mod1"):
            mods.append("<Alt>")
        elif lower in ("shift",):
            mods.append("<Shift>")
        elif lower in ("super", "win", "mod4"):
            mods.append("<Super>")
        else:
            key = p.lower()

    return "".join(mods) + key


def is_gnome_available() -> bool:
    """Check if gsettings and GNOME desktop schemas are available."""
    if not shutil.which("gsettings"):
        return False
    try:
        res = subprocess.run(
            ["gsettings", "list-schemas"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            timeout=2.0,
        )
        return GNOME_MEDIA_KEYS in res.stdout
    except Exception:
        return False


def setup_gnome_shortcut(binding: str = "Ctrl+Alt+Space", executable_cmd: str = "quicklaunch toggle") -> Tuple[bool, str]:
    """Register or update GNOME custom shortcut for QuickLaunch via gsettings.

    Returns:
        (success: bool, message: str)
    """
    if not is_gnome_available():
        return False, "gsettings or GNOME media-keys schema not found on this system."

    gnome_binding = to_gnome_binding(binding)

    try:
        # 1. Fetch current list of custom keybindings
        proc = subprocess.run(
            ["gsettings", "get", GNOME_MEDIA_KEYS, CUSTOM_BINDINGS_KEY],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            check=True,
            timeout=3.0,
        )
        raw_val = proc.stdout.strip()

        # Parse python-like list representation from gsettings
        existing_list = []
        try:
            parsed = ast.literal_eval(raw_val)
            if isinstance(parsed, list):
                existing_list = [str(x) for x in parsed]
        except Exception:
            pass

        # 2. Add quicklaunch path if not already in list
        if QUICKLAUNCH_PATH not in existing_list:
            existing_list.append(QUICKLAUNCH_PATH)
            # Format as string representation for gsettings
            formatted = "[" + ", ".join(f"'{x}'" for x in existing_list) + "]"
            subprocess.run(
                ["gsettings", "set", GNOME_MEDIA_KEYS, CUSTOM_BINDINGS_KEY, formatted],
                check=True,
                timeout=3.0,
            )

        # 3. Configure the custom keybinding properties
        binding_schema = f"{GNOME_MEDIA_KEYS}.custom-keybinding:{QUICKLAUNCH_PATH}"
        subprocess.run(
            ["gsettings", "set", binding_schema, "name", "QuickLaunch"],
            check=True,
            timeout=3.0,
        )
        subprocess.run(
            ["gsettings", "set", binding_schema, "command", executable_cmd],
            check=True,
            timeout=3.0,
        )
        subprocess.run(
            ["gsettings", "set", binding_schema, "binding", gnome_binding],
            check=True,
            timeout=3.0,
        )

        msg = f"GNOME shortcut configured: {binding} ({gnome_binding}) -> '{executable_cmd}'"
        logger.info(msg)
        return True, msg

    except Exception as e:
        msg = f"Failed to configure GNOME custom shortcut: {e}"
        logger.error(msg)
        return False, msg


def remove_gnome_shortcut() -> Tuple[bool, str]:
    """Remove QuickLaunch from GNOME custom shortcuts."""
    if not is_gnome_available():
        return False, "gsettings not available."

    try:
        proc = subprocess.run(
            ["gsettings", "get", GNOME_MEDIA_KEYS, CUSTOM_BINDINGS_KEY],
            stdout=subprocess.PIPE,
            text=True,
            check=True,
            timeout=3.0,
        )
        raw_val = proc.stdout.strip()
        existing_list = []
        try:
            parsed = ast.literal_eval(raw_val)
            if isinstance(parsed, list):
                existing_list = [str(x) for x in parsed]
        except Exception:
            pass

        if QUICKLAUNCH_PATH in existing_list:
            existing_list.remove(QUICKLAUNCH_PATH)
            formatted = "[" + ", ".join(f"'{x}'" for x in existing_list) + "]"
            subprocess.run(
                ["gsettings", "set", GNOME_MEDIA_KEYS, CUSTOM_BINDINGS_KEY, formatted],
                check=True,
                timeout=3.0,
            )
            # Reset binding schema
            binding_schema = f"{GNOME_MEDIA_KEYS}.custom-keybinding:{QUICKLAUNCH_PATH}"
            subprocess.run(["gsettings", "reset-recursively", binding_schema], check=False)
            return True, "QuickLaunch GNOME shortcut removed."

        return True, "QuickLaunch GNOME shortcut was not registered."
    except Exception as e:
        return False, f"Failed to remove GNOME shortcut: {e}"
