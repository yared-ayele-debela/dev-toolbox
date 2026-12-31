# QuickLaunch

QuickLaunch is a GTK3 application launcher and command palette for Linux. It indexes desktop applications, project folders, VS Code-family workspaces, and saved commands, then ranks fuzzy matches using a frequency-and-recency frecency model.


![QuickLaunch screenshot](docs/image.png)

## Features

- Fuzzy search for applications and commands
- Desktop, Snap, and Flatpak application discovery
- Project discovery through Git and package markers
- VS Code, VSCodium, and Cursor workspace discovery
- Saved terminal and background commands
- Live configuration reload
- X11 keybinding and GNOME/Wayland shortcut support
- UNIX socket IPC and systemd user service

## Requirements

- Python 3.10+
- GTK 3 and PyGObject
- `RapidFuzz`
- `PyYAML`
- `watchdog` for optional filesystem watching

```bash
sudo apt update
sudo apt install -y python3-gi python3-gi-cairo gir1.2-gtk-3.0 gir1.2-keybinder-3.0
```

## Installation

```bash
chmod +x install.sh
./install.sh
```

The installer creates the CLI wrapper, configuration file, desktop entry, GNOME shortcut when available, and systemd user service.

## Configuration

The configuration file is:

```text
~/.config/quicklaunch/config.yaml
```

Open it with:

```bash
quicklaunch config
```

Key settings include:

```yaml
hotkey:
  binding: "Ctrl+Alt+Space"
  action: "toggle"

frecency:
  enabled: true
  weight: 0.25
  half_life_days: 14.0

sources:
  applications:
    enabled: true
  projects:
    enabled: true
    root_dirs:
      - "~/Projects"
    max_depth: 2
  vscode:
    enabled: true
  commands:
    enabled: true
```

Configuration changes are watched and reloaded automatically.

## Usage

```bash
# Start the daemon explicitly
quicklaunch daemon

# Toggle, show, or hide the launcher
quicklaunch toggle
quicklaunch show
quicklaunch hide

# Reload configuration and sources
quicklaunch reload

# Check indexed item count and session type
quicklaunch status

# Stop the daemon
quicklaunch quit

# Configure the GNOME Wayland shortcut
quicklaunch setup-hotkey
```

Running `quicklaunch` without a subcommand behaves like `quicklaunch toggle`.

## systemd Service

```bash
systemctl --user start quicklaunch.service
systemctl --user stop quicklaunch.service
systemctl --user restart quicklaunch.service
systemctl --user status quicklaunch.service
journalctl --user -u quicklaunch.service -f
```

## Data Locations

```text
~/.config/quicklaunch/config.yaml
~/.local/share/quicklaunch/
~/.local/share/quicklaunch/quicklaunch.sock
```

## Project Layout

```text
src/quicklaunch/
  main.py       # CLI and application coordinator
  matcher.py    # Fuzzy search
  frecency.py   # Frequency and recency ranking
  executor.py   # Command execution
  ipc.py        # UNIX socket IPC
  sources/      # Applications, projects, workspaces, and commands
  hotkey/       # X11 and Wayland hotkeys
  ui/           # GTK launcher window
tests/
```

## Tests

```bash
python3 -m pytest
```
