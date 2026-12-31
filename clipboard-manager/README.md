# ClipMgr

ClipMgr is a privacy-conscious clipboard history manager for Linux desktops. It captures clipboard changes, categorizes entries, detects sensitive content, and provides a GTK3 search popup for X11 and Wayland sessions.


![Clipboard Manager screenshot](docs/image.png)

## Features

- SQLite clipboard history with full-text search
- Fuzzy terminal and popup search
- Text, code, URL, path, color, and JSON classification
- Secret detection using regular expressions and entropy checks
- Password-manager application detection
- Optional database encryption
- Pinned entries and configurable retention
- JSON import and export
- Direct paste support where `xdotool`, `wtype`, or `ydotool` is available
- Global hotkey support for X11 and GNOME/Wayland

## Requirements

- Python 3.9+
- GTK 3 and PyGObject
- X11 or Wayland
- `rapidfuzz`
- `PyYAML`
- `cryptography`

Suggested Ubuntu packages:

```bash
sudo apt update
sudo apt install -y \
  python3 python3-pip python3-gi python3-gi-cairo \
  gir1.2-gtk-3.0 gir1.2-keybinder-3.0 \
  xclip wl-clipboard xdotool
```

`wtype` or `ydotool` is optional for Wayland direct paste.

## Installation

```bash
chmod +x install.sh
./install.sh
```

The installer creates the CLI wrapper, configuration files, desktop entry, and systemd user service.

## Configuration

The configuration file is located at:

```text
~/.config/clipmgr/config.yaml
```

Important settings include:

```yaml
storage:
  retention_days: 30
  max_size_bytes: 1048576
  deduplicate_strategy: bump
  encryption:
    enabled: false

privacy:
  detect_secrets: true
  detect_password_managers: true
  on_sensitive: flag

hotkey:
  binding: "Ctrl+Alt+V"
  gnome_shortcut_enabled: true
```

With `on_sensitive: flag`, sensitive entries remain in the database but are masked and excluded from normal searches. Use `on_sensitive: skip` to avoid storing them.

## Usage

```bash
# Start the daemon
clipmgr daemon

# Toggle or open the popup
clipmgr toggle
clipmgr popup

# List, search, pin, copy, or paste entries
clipmgr list
clipmgr search "api endpoint"
clipmgr pin 42
clipmgr copy 42
clipmgr paste 42

# Clear entries
clipmgr clear
clipmgr clear --all

# View statistics
clipmgr stats

# Export and import JSON history
clipmgr export -o clipboard.json
clipmgr export --include-sensitive -o clipboard.json
clipmgr import -i clipboard.json
clipmgr import -i clipboard.json --overwrite

# Configure a GNOME shortcut
clipmgr setup-hotkey
```

The default command is `toggle`.

## systemd Service

```bash
systemctl --user start clipmgr.service
systemctl --user stop clipmgr.service
systemctl --user restart clipmgr.service
systemctl --user status clipmgr.service
journalctl --user -u clipmgr.service -f
```

## Data Locations

```text
~/.config/clipmgr/config.yaml
~/.local/share/clipmgr/clipboard.db
~/.local/share/clipmgr/clipmgr.sock
```

## Project Layout

```text
src/clipmgr/
  daemon/       # Clipboard listeners and display-server backends
  detector/     # Content and sensitive-data detection
  hotkey/       # X11 and Wayland hotkey handling
  search/       # Fuzzy matching
  storage/      # SQLite and encryption
  ui/           # GTK popup, preview, and paste handling
  main.py       # CLI and application coordinator
tests/
```

## Tests

```bash
python3 -m pytest
```
