"""Wayland GNOME custom-shortcut configuration and management."""

import ast
import logging
import shutil
import subprocess
from typing import Optional, Tuple

logger = logging.getLogger(__name__)

GNOME_MEDIA_KEYS = "org.gnome.settings-daemon.plugins.media-keys"
CUSTOM_BINDINGS_KEY = "custom-keybindings"
CLIPMGR_PATH = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/clipmgr/"


def to_gnome_binding(binding: str) -> str:
    """Convert human hotkey string to GNOME gsettings accelerator format.

    Examples:
        'Ctrl+Alt+V' -> '<Primary><Alt>v'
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


def setup_gnome_shortcut(
    binding: str = "Ctrl+Alt+V", executable_cmd: str = "clipmgr toggle"
) -> Tuple[bool, str]:
    """Register or update GNOME custom shortcut for ClipMgr via gsettings.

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

        existing_list = []
        try:
            parsed = ast.literal_eval(raw_val)
            if isinstance(parsed, list):
                existing_list = [str(x) for x in parsed]
        except Exception:
            pass

        # 2. Add CLIPMGR_PATH if not already in list
        if CLIPMGR_PATH not in existing_list:
            existing_list.append(CLIPMGR_PATH)
            list_str = str(existing_list)
            subprocess.run(
                ["gsettings", "set", GNOME_MEDIA_KEYS, CUSTOM_BINDINGS_KEY, list_str],
                check=True,
                timeout=3.0,
            )

        # 3. Configure the custom keybinding entry
        custom_schema = f"{GNOME_MEDIA_KEYS}.custom-keybinding:{CLIPMGR_PATH}"
        subprocess.run(
            ["gsettings", "set", custom_schema, "name", "ClipMgr History"],
            check=True,
            timeout=3.0,
        )
        subprocess.run(
            ["gsettings", "set", custom_schema, "command", executable_cmd],
            check=True,
            timeout=3.0,
        )
        subprocess.run(
            ["gsettings", "set", custom_schema, "binding", gnome_binding],
            check=True,
            timeout=3.0,
        )

        return True, f"Configured GNOME shortcut '{binding}' -> '{executable_cmd}'"

    except Exception as e:
        logger.error("Failed to configure GNOME shortcut: %s", e)
        return False, str(e)
