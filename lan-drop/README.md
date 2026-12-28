# LanDrop

Private, account-free file transfer between a phone and computer—or between two computers—on the same Wi-Fi.

Move photos, PDFs, videos, and large files directly over your local network without cables, email attachment limits, accounts, or cloud uploads.

## Screenshots

### Host Dashboard (QR Pairing & Session Controls)

![LanDrop Host Dashboard](docs/host-dashboard.png)

### Explicit Incoming Transfer Approval

![Incoming Transfer Approval Queue](docs/incoming-approval.png)

### Live Transfer Activity & Completion

![Completed Transfer Activity](docs/transfer-completed.png)

### Mobile Peer View (Phone Browser — No App Install)

<p align="center">
  <img src="docs/mobile-peer.png" alt="LanDrop Mobile Peer View" width="320">
</p>

## Features

- **QR Code Pairing**: Displays a crisp QR code in both the Host Dashboard and your terminal. Scan with a phone camera or open the URL on another computer—no app install required.
- **Explicit Approval Gate**: Every incoming transfer displays the sender name, IP, filenames, and sizes and waits for explicit **Approve** or **Decline** confirmation before any bytes are written to disk.
- **Bidirectional Transfers**: Send files from phone/computer to the host, or drag-and-drop (or pass `--send`) files from the host to the connected device with receiver approval.
- **Auto-Expiring Sessions**: Sessions expire automatically after a configurable timeout (15 minutes by default). Expired links return `410 Gone` and clean up temporary files automatically.
- **Live Progress & Integrity Verification**: Real-time byte progress bars, transfer speed (MB/s), ETA, cancellation, SHA-256 verification, and atomic `.part` file writes so partial uploads never corrupt your folder.
- **Local-Network-Only & 100% Offline**: Zero accounts, zero cloud relays, zero external CDNs or fonts. Non-LAN IP addresses are rejected by default, and Host Controls are restricted strictly to `localhost` + an ephemeral host token.
- **Dark & Light Utility Theme**: Clean desktop/mobile interface with automatic system color-scheme detection and a persistent manual theme toggle.

## Quick Start

```bash
cd lan-drop
./install.sh
landrop
```

Or run directly from the virtual environment without installing globally:

```bash
cd lan-drop
python3 -m venv .venv
.venv/bin/pip install -e ".[dev]"
.venv/bin/landrop
```

## CLI Options

```bash
landrop [options]
```

| Flag | Default | Description |
|---|---|---|
| `-d, --dir PATH` | `~/Downloads/LanDrop` | Folder where approved incoming files are saved |
| `-p, --port PORT` | `8765` | Local port (`0` picks a random available port) |
| `--host IP` | Auto-detected LAN IP | Override the advertised LAN IPv4 address |
| `--ttl MINUTES` | `15` | Automatic session expiration timeout (1–240 min) |
| `--max-size-mb MB` | `10240` (10 GiB) | Maximum allowed size per file |
| `--name NAME` | System hostname | Device name shown on the transfer page |
| `--send FILE [...]` | None | Immediately queue local files to offer to the connected device |
| `--allow-all-ips` | Off | Allow connections from any IP subnet (for multi-VLAN campus/office Wi-Fi) |
| `--no-open` | Off | Do not auto-open the Host Dashboard in your browser |

### Examples

```bash
# Default 15-minute session saving to ~/Downloads/LanDrop
landrop

# Save to a custom folder with a 5-minute auto-expiring session
landrop --dir ~/Desktop/Incoming --ttl 5

# Immediately offer a PDF and photo to your phone
landrop --send report.pdf vacation.jpg
```

## Security Model

- **Local-Network-Only Middleware**: Only private RFC 1918 subnets (`10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`), link-local, IPv6 ULA, and loopback addresses are accepted.
- **Strict Host/Peer Isolation**: Host controls (`/host`, `/api/host/*`) require both a loopback source IP (`127.0.0.1` / `::1`) and a 256-bit `HttpOnly; SameSite=Strict` host token. Remote devices cannot approve their own uploads.
- **Server-Enforced Approval & Size Limits**: Uploading bytes before the host clicks **Approve** returns `403 Forbidden`. Streams exceeding the approved file size are immediately aborted and deleted.
- **Safe Filenames & Atomic Saves**: Filenames are sanitized against path traversal (`../`, null bytes, control chars), deduplicated (`photo (1).jpg`), streamed into `.landrop-*.part` files, and atomically renamed on exact completion.

## Running Tests

```bash
cd lan-drop
.venv/bin/pytest
```

## Uninstall

```bash
cd lan-drop
./uninstall.sh
```
