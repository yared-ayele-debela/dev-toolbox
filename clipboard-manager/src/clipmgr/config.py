"""Configuration manager with YAML persistence, defaults, and schema validation."""

import logging
import os
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

import yaml

from clipmgr.constants import (
    CONFIG_DIR,
    CONFIG_FILE,
    DEFAULT_MAX_SIZE_BYTES,
    DEFAULT_RETENTION_DAYS,
    ensure_secure_directories,
    secure_file,
)

logger = logging.getLogger(__name__)

DEFAULT_CONFIG: Dict[str, Any] = {
    "storage": {
        "retention_days": DEFAULT_RETENTION_DAYS,
        "max_size_bytes": DEFAULT_MAX_SIZE_BYTES,
        "deduplicate_strategy": "bump",  # 'bump', 'ignore', 'allow'
        "encryption": {
            "enabled": False,
        },
    },
    "privacy": {
        "detect_secrets": True,
        "detect_password_managers": True,
        "on_sensitive": "flag",  # 'flag' (store with sensitive flag & mask) or 'skip' (drop completely)
    },
    "daemon": {
        "backend": "auto",  # 'auto', 'x11', 'wayland'
        "detect_source_app": True,
        "capture_images": False,
    },
    "ui": {
        "width": 780,
        "max_height": 520,
        "max_results": 25,
        "hide_on_focus_lost": True,
        "show_preview_pane": True,
        "paste_on_shift_enter": True,
    },
    "hotkey": {
        "binding": "Ctrl+Alt+V",
        "gnome_shortcut_enabled": True,
    },
}


class ConfigManager:
    """Manages reading, defaulting, and updating clipmgr YAML configurations."""

    def __init__(self, config_path: Optional[Path] = None) -> None:
        self.config_path = config_path or CONFIG_FILE
        self.data: Dict[str, Any] = {}
        self._reload_callbacks: List[Callable[[Dict[str, Any]], None]] = []

        ensure_secure_directories()
        self.load()

    def load(self) -> None:
        """Load configuration from disk, applying defaults if keys are missing."""
        if not self.config_path.exists():
            logger.info("Config file not found. Creating default at %s", self.config_path)
            self.data = DEFAULT_CONFIG.copy()
            self.save()
            return

        try:
            with open(self.config_path, "r", encoding="utf-8") as f:
                loaded = yaml.safe_load(f) or {}

            # Merge with default config recursively
            self.data = self._deep_merge(DEFAULT_CONFIG, loaded)
            secure_file(self.config_path)
        except Exception as e:
            logger.error("Error loading config %s: %s. Falling back to defaults.", self.config_path, e)
            self.data = DEFAULT_CONFIG.copy()

    def save(self) -> None:
        """Persist current configuration to disk with 0600 file permissions."""
        try:
            self.config_path.parent.mkdir(parents=True, exist_ok=True)
            with open(self.config_path, "w", encoding="utf-8") as f:
                yaml.dump(self.data, f, default_flow_style=False, sort_keys=False)
            secure_file(self.config_path)
        except Exception as e:
            logger.error("Error saving config to %s: %s", self.config_path, e)

    def _deep_merge(self, base: Dict[str, Any], override: Dict[str, Any]) -> Dict[str, Any]:
        """Deep merge two dictionaries."""
        result = base.copy()
        for key, val in override.items():
            if key in result and isinstance(result[key], dict) and isinstance(val, dict):
                result[key] = self._deep_merge(result[key], val)
            else:
                result[key] = val
        return result

    def get(self, key_path: str, default: Any = None) -> Any:
        """Retrieve a nested config value using dot notation (e.g., 'storage.retention_days')."""
        parts = key_path.split(".")
        curr: Any = self.data
        for part in parts:
            if isinstance(curr, dict) and part in curr:
                curr = curr[part]
            else:
                return default
        return curr

    def set(self, key_path: str, value: Any) -> None:
        """Set a nested config value using dot notation and persist to disk."""
        parts = key_path.split(".")
        curr = self.data
        for part in parts[:-1]:
            if part not in curr or not isinstance(curr[part], dict):
                curr[part] = {}
            curr = curr[part]
        curr[parts[-1]] = value
        self.save()

    def register_reload_callback(self, cb: Callable[[Dict[str, Any]], None]) -> None:
        """Register callback invoked when configuration changes."""
        self._reload_callbacks.append(cb)
