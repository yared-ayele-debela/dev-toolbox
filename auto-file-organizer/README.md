# File Auto-Organizer

File Auto-Organizer is a Linux background service that automatically moves new or existing files into configured folders based on file extensions.

It uses Linux `inotify` events through `watchdog`, so it reacts to filesystem changes without continuously polling directories.


![Auto File Organizer screenshot](docs/image.png)

## Features

- Watches multiple directories, including `~/Downloads` and `~/Desktop`
- Uses extension-based category rules
- Supports PDFs, documents, spreadsheets, images, videos, audio, archives, installers, code, and custom categories
- Waits for downloaded files to stabilize before moving them
- Ignores browser temporary extensions such as `.part`, `.tmp`, `.crdownload`, and `.download`
- Supports numeric, timestamp, or skip collision handling
- Supports one-time scans and live watching
- Includes dry-run mode and rotating audit logs
- Runs as a systemd user service

## Requirements

- Ubuntu or another Linux distribution with Python 3.10+
- `python3-venv`
- `watchdog`
- `PyYAML`

## Installation

```bash
chmod +x install.sh
./install.sh
```

The installer creates a virtual environment, installs the package, initializes the user configuration, and enables a systemd user service.

For manual installation:

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -e .
```

## Configuration

The default user configuration is:

```text
~/.config/file-organizer/config.yaml
```

Initialize or inspect it with:

```bash
file-organizer config --init
file-organizer config --path
file-organizer config --dump
```

Example:

```yaml
watch_directories:
  - "~/Downloads"
  - "~/Desktop"

recursive: false
conflict_resolution: "numeric"

stability:
  check_interval_seconds: 1.0
  min_stable_checks: 2
  max_wait_seconds: 30

ignore_hidden: true
unmatched_category: "leave"

categories:
  PDFs:
    folder: "PDFs"
    extensions:
      - ".pdf"
  Images:
    folder: "Images"
    extensions:
      - ".jpg"
      - ".png"
      - ".webp"
```

The service can be restarted after editing the configuration:

```bash
file-organizer reload
```

## Usage

```bash
# Watch in the foreground
file-organizer watch

# Watch selected directories
file-organizer -d ~/Downloads -d ~/Desktop watch

# Organize existing files once
file-organizer scan

# The organize alias performs the same operation
file-organizer organize

# Preview moves without changing the filesystem
file-organizer scan --dry-run

# Use multiple worker threads
file-organizer watch --workers 8

# Show status
file-organizer status
```

The default command is `watch`, so `file-organizer` starts the foreground watcher.

## systemd Service

```bash
systemctl --user start file-organizer.service
systemctl --user stop file-organizer.service
systemctl --user restart file-organizer.service
systemctl --user status file-organizer.service
journalctl --user -u file-organizer.service -f
```

Log file:

```text
~/.local/state/file-organizer/file-organizer.log
```

## Project Layout

```text
file_organizer/
  cli.py       # Command-line interface
  config.py    # YAML/JSON configuration loading
  watcher.py   # inotify event handling
  organizer.py # File classification and move operations
  service.py   # systemd service helpers
  logger.py    # Rotating audit logging
config/
  default_config.yaml
systemd/
  file-organizer.service
tests/
```

## Tests

```bash
python3 -m pytest
```
