"""GTK3 modern popup window for QuickLaunch."""

import logging
from pathlib import Path
from typing import Callable, List, Optional

import gi
gi.require_version("Gtk", "3.0")
gi.require_version("Gdk", "3.0")
from gi.repository import Gdk, GLib, Gtk

from quicklaunch.constants import APP_NAME, APP_TITLE
from quicklaunch.executor import ExecutionEngine
from quicklaunch.matcher import FuzzyMatcher
from quicklaunch.models import ItemType, LauncherItem
from quicklaunch.sources.registry import SourceRegistry

logger = logging.getLogger(__name__)


class LauncherWindow(Gtk.Window):
    """Main launcher popup window styled like Raycast/Alfred."""

    def __init__(
        self,
        registry: SourceRegistry,
        matcher: FuzzyMatcher,
        executor: ExecutionEngine,
        config: dict,
    ) -> None:
        super().__init__(type=Gtk.WindowType.TOPLEVEL)

        self.registry = registry
        self.matcher = matcher
        self.executor = executor
        self.config = config

        self.current_results: List[LauncherItem] = []
        self._is_visible = False

        self._init_window_settings()
        self._load_css()
        self._build_ui()
        self._connect_signals()

        # Initial search query load
        self.perform_search("")

    def _init_window_settings(self) -> None:
        """Configure GTK window attributes."""
        self.set_title(APP_TITLE)
        self.set_role("quicklaunch-popup")
        self.set_app_paintable(True)
        self.set_decorated(False)
        self.set_skip_taskbar_hint(True)
        self.set_skip_pager_hint(True)
        self.set_keep_above(True)
        self.set_resizable(False)

        width = int(self.config.get("ui", {}).get("width", 680))
        self.set_default_size(width, -1)

        # Enable RGBA transparency if screen compositor allows
        screen = self.get_screen()
        visual = screen.get_rgba_visual()
        if visual and screen.is_composited():
            self.set_visual(visual)

        self.get_style_context().add_class("quicklaunch-window")

    def _load_css(self) -> None:
        """Load external CSS styling."""
        css_file = Path(__file__).parent / "style.css"
        if css_file.exists():
            provider = Gtk.CssProvider()
            try:
                provider.load_from_path(str(css_file))
                screen = Gdk.Screen.get_default()
                if screen:
                    Gtk.StyleContext.add_provider_for_screen(
                        screen, provider, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION
                    )
            except Exception as e:
                logger.warning("Failed to load CSS stylesheet: %s", e)

    def _build_ui(self) -> None:
        """Construct the visual components of the launcher."""
        # Main layout container
        self.main_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        self.main_box.get_style_context().add_class("main-container")
        self.add(self.main_box)

        # Search Bar Box
        search_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        search_box.get_style_context().add_class("search-box")

        # Search Icon
        search_icon = Gtk.Image.new_from_icon_name("system-search-symbolic", Gtk.IconSize.MENU)
        search_icon.get_style_context().add_class("search-icon")
        search_box.pack_start(search_icon, False, False, 0)

        # Search Input Entry
        placeholder = self.config.get("ui", {}).get(
            "placeholder", "Search projects, workspaces, commands... (Esc to close)"
        )
        self.search_entry = Gtk.Entry()
        self.search_entry.set_placeholder_text(placeholder)
        self.search_entry.set_has_frame(False)
        self.search_entry.get_style_context().add_class("search-entry")
        search_box.pack_start(self.search_entry, True, True, 0)

        self.main_box.pack_start(search_box, False, False, 0)

        # Results Scrolled Container
        self.scroller = Gtk.ScrolledWindow()
        self.scroller.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        self.scroller.get_style_context().add_class("results-scroller")
        self.scroller.set_propagate_natural_height(True)
        max_height = int(self.config.get("ui", {}).get("max_height", 460))
        self.scroller.set_max_content_height(max_height)

        # Results ListBox
        self.list_box = Gtk.ListBox()
        self.list_box.set_selection_mode(Gtk.SelectionMode.SINGLE)
        self.list_box.get_style_context().add_class("results-list")
        self.scroller.add(self.list_box)

        self.main_box.pack_start(self.scroller, True, True, 0)

        # Footer Bar
        footer = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=12)
        footer.get_style_context().add_class("footer-bar")

        self.count_label = Gtk.Label(label="0 results")
        self.count_label.get_style_context().add_class("footer-text")
        footer.pack_start(self.count_label, False, False, 0)

        hint_label = Gtk.Label()
        hint_label.set_markup(
            "<span weight='bold' foreground='#89b4fa'>↑↓</span> <span foreground='#a6adc8'>Navigate</span>   "
            "<span weight='bold' foreground='#89b4fa'>↵</span> <span foreground='#a6adc8'>Open</span>   "
            "<span weight='bold' foreground='#89b4fa'>Alt+↵</span> <span foreground='#a6adc8'>Terminal</span>   "
            "<span weight='bold' foreground='#89b4fa'>Esc</span> <span foreground='#a6adc8'>Dismiss</span>"
        )
        footer.pack_end(hint_label, False, False, 0)

        self.main_box.pack_start(footer, False, False, 0)

    def _connect_signals(self) -> None:
        """Connect UI signals and event handlers."""
        self.search_entry.connect("changed", self._on_entry_changed)
        self.search_entry.connect("key-press-event", self._on_entry_key_press)
        self.connect("key-press-event", self._on_window_key_press)
        self.connect("focus-out-event", self._on_focus_out)
        self.list_box.connect("row-activated", self._on_row_activated)

    def reposition_window(self) -> None:
        """Position window horizontally centered and 18% down from top of active screen."""
        screen = self.get_screen()
        display = screen.get_display()
        pointer = display.get_default_seat().get_pointer()

        # Determine monitor where the pointer currently resides
        if pointer:
            _, x_root, y_root = pointer.get_position()
            monitor = display.get_monitor_at_point(x_root, y_root)
        else:
            monitor = display.get_primary_monitor() or display.get_monitor(0)

        if monitor:
            geom = monitor.get_geometry()
            width = int(self.config.get("ui", {}).get("width", 680))
            pos_x = geom.x + (geom.width - width) // 2
            pos_y = geom.y + int(geom.height * 0.18)
            self.move(pos_x, pos_y)
        else:
            self.set_position(Gtk.WindowPosition.CENTER)

    def _on_entry_changed(self, entry: Gtk.Entry) -> None:
        """Handle live text typing."""
        query = entry.get_text()
        self.perform_search(query)

    def perform_search(self, query: str) -> None:
        """Filter items and update the UI rows."""
        all_items = self.registry.get_all_items()
        max_results = int(self.config.get("ui", {}).get("max_results", 9))
        self.current_results = self.matcher.search(query, all_items, limit=max_results)

        # Clear existing rows
        for child in self.list_box.get_children():
            self.list_box.remove(child)

        # Populate rows
        for item in self.current_results:
            row = self._create_row_widget(item)
            self.list_box.add(row)

        self.list_box.show_all()

        # Select first result if available
        first_row = self.list_box.get_row_at_index(0)
        if first_row:
            self.list_box.select_row(first_row)

        # Update footer count
        count = len(self.current_results)
        self.count_label.set_text(f"{count} {'result' if count == 1 else 'results'}")

    def _create_row_widget(self, item: LauncherItem) -> Gtk.ListBoxRow:
        """Build a sleek row representing a LauncherItem."""
        row = Gtk.ListBoxRow()
        row.get_style_context().add_class("result-row")
        row._item_data = item

        h_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        h_box.set_margin_top(4)
        h_box.set_margin_bottom(4)
        h_box.set_margin_start(6)
        h_box.set_margin_end(6)

        # Item Type Icon
        icon_name = item.icon_name
        # Fallbacks for specific types
        if item.item_type == ItemType.PROJECT:
            icon_name = "folder"
        elif item.item_type == ItemType.VSCODE:
            icon_name = "code" if Gtk.IconTheme.get_default().has_icon("code") else "text-x-generic"
        elif item.item_type == ItemType.COMMAND:
            icon_name = "utilities-terminal" if item.run_in_terminal else "system-run"
        elif item.item_type == ItemType.APPLICATION:
            if not Gtk.IconTheme.get_default().has_icon(icon_name):
                icon_name = "application-x-executable"

        icon = Gtk.Image.new_from_icon_name(icon_name, Gtk.IconSize.LARGE_TOOLBAR)
        icon.get_style_context().add_class("item-icon")
        h_box.pack_start(icon, False, False, 0)

        # Text labels container
        text_vbox = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
        title_lbl = Gtk.Label(xalign=0)
        title_lbl.set_text(item.title)
        title_lbl.set_ellipsize(3)  # PANGO_ELLIPSIZE_END
        title_lbl.get_style_context().add_class("item-title")

        subtitle_lbl = Gtk.Label(xalign=0)
        subtitle_lbl.set_text(item.subtitle)
        subtitle_lbl.set_ellipsize(3)
        subtitle_lbl.get_style_context().add_class("item-subtitle")

        text_vbox.pack_start(title_lbl, False, False, 0)
        text_vbox.pack_start(subtitle_lbl, False, False, 0)
        h_box.pack_start(text_vbox, True, True, 0)

        # Badge pill
        badge_lbl = Gtk.Label()
        badge_lbl.set_text(item.get_badge_label())
        badge_lbl.get_style_context().add_class("badge")
        badge_lbl.get_style_context().add_class(item.get_badge_css_class())
        h_box.pack_end(badge_lbl, False, False, 0)

        row.add(h_box)
        return row

    def _on_entry_key_press(self, entry: Gtk.Entry, event: Gdk.EventKey) -> bool:
        """Handle keyboard navigation keys from the search entry."""
        keyval = event.keyval
        state = event.state

        # Down arrow or Ctrl+N / Ctrl+J
        if keyval in (Gdk.KEY_Down, Gdk.KEY_KP_Down) or (
            (state & Gdk.ModifierType.CONTROL_MASK) and keyval in (Gdk.KEY_n, Gdk.KEY_j)
        ):
            self._move_selection(1)
            return True

        # Up arrow or Ctrl+P / Ctrl+K
        elif keyval in (Gdk.KEY_Up, Gdk.KEY_KP_Up) or (
            (state & Gdk.ModifierType.CONTROL_MASK) and keyval in (Gdk.KEY_p, Gdk.KEY_k)
        ):
            self._move_selection(-1)
            return True

        # Return / Enter
        elif keyval in (Gdk.KEY_Return, Gdk.KEY_KP_Enter):
            action_type = "primary"
            if state & Gdk.ModifierType.MOD1_MASK:  # Alt
                action_type = "secondary"
            elif state & Gdk.ModifierType.CONTROL_MASK:  # Ctrl
                action_type = "open_vscode"
            self._activate_selected_item(action_type)
            return True

        # Escape
        elif keyval == Gdk.KEY_Escape:
            self.hide_launcher()
            return True

        return False

    def _on_window_key_press(self, window: Gtk.Window, event: Gdk.EventKey) -> bool:
        """Catch window-level Escape or execution keys."""
        if event.keyval == Gdk.KEY_Escape:
            self.hide_launcher()
            return True
        return False

    def _on_focus_out(self, widget: Gtk.Widget, event: Gdk.EventFocus) -> bool:
        """Auto-hide launcher when focus is lost."""
        hide_on_blur = self.config.get("ui", {}).get("hide_on_focus_lost", True)
        if hide_on_blur:
            self.hide_launcher()
        return False

    def _move_selection(self, delta: int) -> None:
        """Move list row selection by delta (+1 down, -1 up)."""
        selected_row = self.list_box.get_selected_row()
        if not selected_row:
            target_index = 0
        else:
            idx = selected_row.get_index()
            target_index = max(0, min(len(self.current_results) - 1, idx + delta))

        target_row = self.list_box.get_row_at_index(target_index)
        if target_row:
            self.list_box.select_row(target_row)
            # Ensure target row is visible in scrolled viewport
            adj = self.scroller.get_vadjustment()
            if adj:
                row_alloc = target_row.get_allocation()
                adj.clamp_page(row_alloc.y, row_alloc.y + row_alloc.height)

    def _on_row_activated(self, list_box: Gtk.ListBox, row: Gtk.ListBoxRow) -> None:
        """Handle row activation (e.g. mouse double-click or Enter)."""
        item: LauncherItem = getattr(row, "_item_data", None)
        if item:
            self.executor.execute(item, action_type="primary")
            self.hide_launcher()

    def _activate_selected_item(self, action_type: str = "primary") -> None:
        """Execute selected item with specified action."""
        selected_row = self.list_box.get_selected_row()
        if not selected_row:
            return

        item: LauncherItem = getattr(selected_row, "_item_data", None)
        if item:
            logger.info("Executing item '%s' (action=%s)", item.id, action_type)
            self.executor.execute(item, action_type=action_type)
            self.hide_launcher()

    def show_launcher(self) -> None:
        """Present the launcher window instantly."""
        self.reposition_window()
        self.show_all()
        self.present()
        self.search_entry.grab_focus()
        self.search_entry.select_region(0, -1)
        self._is_visible = True

    def hide_launcher(self) -> None:
        """Hide the launcher window and clear search text."""
        self.hide()
        self.search_entry.set_text("")
        self._is_visible = False

    def toggle(self) -> None:
        """Toggle launcher window between visible and hidden states."""
        if self._is_visible:
            self.hide_launcher()
        else:
            self.show_launcher()
