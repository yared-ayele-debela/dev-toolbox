"""Abstract base class for QuickLaunch plugin sources."""

from abc import ABC, abstractmethod
from typing import Any, Dict, List, Optional

from quicklaunch.models import LauncherItem


class BaseSource(ABC):
    """Abstract interface that every indexable source plugin must implement."""

    @property
    @abstractmethod
    def id(self) -> str:
        """Unique identifier for this source plugin (e.g. 'projects', 'vscode')."""
        pass

    @property
    @abstractmethod
    def name(self) -> str:
        """Human-readable display name for this source plugin."""
        pass

    @abstractmethod
    def get_items(self) -> List[LauncherItem]:
        """Return the list of indexed items provided by this source."""
        pass

    @abstractmethod
    def refresh(self) -> None:
        """Refresh and re-index items (e.g. rescan disk or storage)."""
        pass

    def handle_action(self, item: LauncherItem, action_type: str = "primary") -> bool:
        """Handle custom action execution for an item.

        Returns True if handled by this source, False to let the default
        executor handle it.
        """
        return False

    def on_config_reload(self, config_data: Dict[str, Any]) -> None:
        """Hook called when configuration changes on disk."""
        pass

    def shutdown(self) -> None:
        """Clean up any watchers, timers, or background threads."""
        pass
