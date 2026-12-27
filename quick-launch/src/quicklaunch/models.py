"""Data models and type definitions for QuickLaunch."""

from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Callable, Dict, List, Optional


class ItemType(str, Enum):
    """Types of launcher items."""
    PROJECT = "project"
    VSCODE = "vscode"
    COMMAND = "command"
    APPLICATION = "app"
    CUSTOM = "custom"


@dataclass
class ItemAction:
    """An executable action associated with a launcher item."""
    id: str
    name: str
    description: str
    shortcut_hint: str = "↵"
    is_primary: bool = False


@dataclass
class LauncherItem:
    """A single unified item in the searchable index."""
    id: str
    title: str
    subtitle: str
    item_type: ItemType
    source_id: str
    path: Optional[str] = None
    command: Optional[str] = None
    run_in_terminal: bool = False
    working_dir: Optional[str] = None
    tags: List[str] = field(default_factory=list)
    icon_name: str = "system-run"
    score: float = 0.0
    frecency_score: float = 0.0
    actions: List[ItemAction] = field(default_factory=list)
    metadata: Dict[str, Any] = field(default_factory=dict)

    def get_badge_label(self) -> str:
        """Return a readable tag/badge string for the UI."""
        mapping = {
            ItemType.PROJECT: "Project",
            ItemType.VSCODE: "VS Code",
            ItemType.COMMAND: "Command",
            ItemType.APPLICATION: "App",
            ItemType.CUSTOM: "Custom",
        }
        return mapping.get(self.item_type, self.item_type.value.capitalize())

    def get_badge_css_class(self) -> str:
        """Return CSS class name for styling the badge."""
        mapping = {
            ItemType.PROJECT: "badge-project",
            ItemType.VSCODE: "badge-vscode",
            ItemType.COMMAND: "badge-command",
            ItemType.APPLICATION: "badge-app",
            ItemType.CUSTOM: "badge-custom",
        }
        return mapping.get(self.item_type, "badge-default")

    def get_searchable_text(self) -> str:
        """Aggregate all searchable fields for indexing."""
        parts = [self.title, self.subtitle]
        if self.path:
            parts.append(self.path)
        if self.command:
            parts.append(self.command)
        if self.tags:
            parts.extend(self.tags)
        return " ".join(parts)
