"""Unit tests for ConfigManager and hot reload listeners."""

import time
from pathlib import Path
import yaml

from quicklaunch.config import ConfigManager


def test_config_manager_defaults(temp_dir: Path) -> None:
    """Verify ConfigManager creates default config when file does not exist."""
    cfg_file = temp_dir / "config.yaml"
    mgr = ConfigManager(config_path=cfg_file, enable_watcher=False)

    assert cfg_file.exists()
    assert mgr.get("ui.width") == 680
    assert mgr.get("hotkey.binding") == "Ctrl+Alt+Space"
    assert mgr.get("nonexistent.key", "fallback") == "fallback"


def test_config_manager_custom_overrides(temp_dir: Path) -> None:
    """Verify custom config values override defaults while preserving untouched keys."""
    cfg_file = temp_dir / "config.yaml"
    custom_data = {
        "ui": {
            "width": 800,
        },
        "hotkey": {
            "binding": "Super+Space",
        }
    }
    cfg_file.write_text(yaml.safe_dump(custom_data), encoding="utf-8")

    mgr = ConfigManager(config_path=cfg_file, enable_watcher=False)

    assert mgr.get("ui.width") == 800
    assert mgr.get("hotkey.binding") == "Super+Space"
    # Preserved defaults
    assert mgr.get("frecency.enabled") is True
    assert mgr.get("sources.projects.enabled") is True


def test_config_hot_reload_callback(temp_dir: Path) -> None:
    """Verify watcher detects file modifications and invokes registered callbacks."""
    cfg_file = temp_dir / "config.yaml"
    mgr = ConfigManager(config_path=cfg_file, enable_watcher=True)

    reloaded = []

    def on_reload(cfg):
        reloaded.append(cfg)

    mgr.register_reload_callback(on_reload)

    # Update file with new value
    time.sleep(0.5)
    updated = {"ui": {"width": 950}}
    cfg_file.write_text(yaml.safe_dump(updated), encoding="utf-8")

    # Wait briefly for background watcher loop
    for _ in range(25):
        if reloaded:
            break
        time.sleep(0.1)

    mgr.shutdown()
    assert len(reloaded) > 0
    assert mgr.get("ui.width") == 950
