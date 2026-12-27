# Dev-Toolbox

Dev-Toolbox is a Linux-focused monorepo containing independent developer utilities, background daemons, and desktop applications. Each tool is self-contained with its own dependencies, installer, configuration, documentation, and tests.

## Tools

| Tool | Description | Technology |
|---|---|---|
| [Clipboard Manager](./clipboard-manager) | Privacy-focused clipboard history, secret detection, and GTK3 search | Python, GTK3, SQLite FTS5 |
| [File Auto-Organizer](./auto-file-organizer) | Real-time extension-based file sorting | Python, Watchdog, PyYAML, systemd |
| [AeroPDF](./pdf-reader) | PDF and Markdown desktop reader | Tauri 2, Rust, React, TypeScript |
| [Personal Vault](./personal-vault) | Authenticated file and directory encryption | Python, AES-256-GCM, Argon2id |
| [QuickLaunch](./quick-launch) | Application, project, workspace, and command launcher | Python, GTK3, RapidFuzz, systemd |
| [LanDrop](./lan-drop) | Private, account-free local Wi-Fi file transfer with QR pairing and transfer approval | Python, aiohttp, segno, HTML/CSS/JS |

## Repository Layout

```text
dev-toolbox/
├── auto-file-organizer/  # inotify file organization daemon
├── clipboard-manager/    # clipboard history and search
├── lan-drop/             # private local-network QR file transfer
├── pdf-reader/           # Tauri PDF and Markdown reader
├── personal-vault/       # AES-256-GCM and Argon2id CLI
├── quick-launch/         # GTK3 application and command launcher
├── LICENSE
└── README.md
```

## Getting Started

Enter one of the tool directories and use its dedicated installer or development commands:

```bash
# Clipboard Manager
cd clipboard-manager
./install.sh

# File Auto-Organizer
cd ../auto-file-organizer
./install.sh

# AeroPDF development
cd ../pdf-reader
pnpm install
pnpm tauri dev

# Personal Vault
cd ../personal-vault
./install.sh
vault --help

# QuickLaunch
cd ../quick-launch
./install.sh

# LanDrop
cd ../lan-drop
./install.sh
landrop --help
```

Each tool has a README with detailed requirements, installation steps, configuration, command reference, and testing instructions.

## Running Tests

The Python tools use `pytest` from their own directories:

```bash
cd clipboard-manager && python3 -m pytest
cd ../auto-file-organizer && python3 -m pytest
cd ../quick-launch && python3 -m pytest
cd ../lan-drop && .venv/bin/pytest
```

AeroPDF validates the frontend and Rust sides separately:

```bash
cd pdf-reader
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```

## License

This repository is released under the [MIT License](./LICENSE).
