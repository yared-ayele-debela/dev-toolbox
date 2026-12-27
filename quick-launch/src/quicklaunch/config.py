"""Configuration manager and hot-reload listener for QuickLaunch."""

import logging
import os
import threading
import time
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional
import yaml

from quicklaunch.constants import CONFIG_DIR, CONFIG_FILE, DEFAULT_CONFIG_YAML

logger = logging.getLogger(__name__)


class ConfigManager:
    """Loads, validates, and dynamically watches the YAML configuration file."""

    def __init__(self, config_path: Optional[Path] = None, enable_watcher: bool = True) -> None:
        self.config_path = Path(config_path) if config_path else CONFIG_FILE
        self._config: Dict[str, Any] = {}
        self._lock = threading.RLock()
        self._callbacks: List[Callable[[Dict[str, Any]], None]] = []
        self._last_mtime: float = 0.0
        self._stop_event = threading.Event()
        self._watcher_thread: Optional[threading.Thread] = None

        self.load()

        if enable_watcher:
            self._start_watcher()

    def _ensure_default_config_exists(self) -> None:
        """Write default configuration file if not already present."""
        if not self.config_path.exists():
            try:
                self.config_path.parent.mkdir(parents=True, exist_ok=True)
                with open(self.config_path, "w", encoding="utf-8") as f:
                    f.write(DEFAULT_CONFIG_YAML)
                logger.info("Generated default configuration at %s", self.config_path)
            except Exception as e:
                logger.error("Failed to write default config file: %s", e)

    def load(self) -> Dict[str, Any]:
        """Load configuration from file, falling back to built-in defaults."""
        self._ensure_default_config_exists()

        loaded_data: Dict[str, Any] = {}
        if self.config_path.exists():
            try:
                self._last_mtime = self.config_path.stat().st_mtime
                with open(self.config_path, "r", encoding="utf-8") as f:
                    parsed = yaml.safe_load(f)
                    if isinstance(parsed, dict):
                        loaded_data = parsed
            except Exception as e:
                logger.error("Error reading config file %s: %s", self.config_path, e)

        # Merge with defaults to guarantee all required keys exist
        default_dict = yaml.safe_load(DEFAULT_CONFIG_YAML) or {}
        merged = self._deep_merge(default_dict, loaded_data)

        with self._lock:
            self._config = merged

        return merged

    def _deep_merge(self, base: dict, override: dict) -> dict:
        """Recursively merge override dictionary into base dictionary."""
        result = dict(base)
        for key, value in override.items():
            if key in result and isinstance(result[key], dict) and isinstance(value, dict):
                result[key] = self._deep_merge(result[key], value)
            else:
                result[key] = value
        return result

    def get(self, key_path: str, default: Any = None) -> Any:
        """Get configuration value by dot-separated path (e.g. 'ui.width')."""
        with self._lock:
            keys = key_path.split(".")
            curr = self._config
            for k in keys:
                if isinstance(curr, dict) and k in curr:
                    curr = curr[k]
                else:
                    return default
            return curr

    @property
    def raw_data(self) -> Dict[str, Any]:
        """Return shallow copy of current configuration dictionary."""
        with self._lock:
            return dict(self._config)

    def register_reload_callback(self, callback: Callable[[Dict[str, Any]], None]) -> None:
        """Register a function to be called when configuration file changes."""
        with self._lock:
            if callback not in self._callbacks:
                self._callbacks.append(callback)

    def _notify_callbacks(self) -> None:
        """Notify all listeners that configuration has been reloaded."""
        with self._lock:
            callbacks = list(self._callbacks)
            data = dict(self._config)

        for cb in callbacks:
            try:
                cb(data)
            except Exception as e:
                logger.error("Error invoking config reload callback: %s", e)

    def _start_watcher(self) -> None:
        """Start background polling thread to detect file modification times."""
        def watcher_loop():
            while not self._stop_event.wait(1.5):
                try:
                    if self.config_path.exists():
                        mtime = self.config_path.stat().st_mtime
                        if mtime > self._last_mtime:
                            logger.info("Config file modification detected (%s). Reloading...", self.config_path)
                            self.load()
                            self._notify_callbacks()
                except Exception as e:
                    logger.debug("Error checking config mtime: %s", e)

        self._watcher_thread = threading.Thread(target=watcher_loop, daemon=True)
        self._watcher_thread.start()

    def shutdown(self) -> None:
        """Stop watcher thread."""
        self._stop_event.set()
