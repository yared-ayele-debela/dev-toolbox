"""Command-line entrypoint for LanDrop."""

from __future__ import annotations

import argparse
import asyncio
import signal
import sys
import webbrowser
from pathlib import Path

from aiohttp import web

from . import __version__
from .config import (
    AppConfig,
    DEFAULT_MAX_FILE_SIZE,
    DEFAULT_PORT,
    DEFAULT_TTL_SECONDS,
    is_loopback_ip,
)
from .qr import generate_qr_terminal
from .server import APP_MANAGER_KEY, APP_PORT_KEY, _host_url, _peer_url, create_app


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="landrop",
        description=(
            "LanDrop — Private, account-free file transfer over your local Wi-Fi.\n"
            "Starts a local transfer server, displays a QR code, requires explicit "
            "approval for incoming transfers, and expires sessions automatically."
        ),
    )
    parser.add_argument(
        "-d",
        "--dir",
        type=Path,
        default=Path.home() / "Downloads" / "LanDrop",
        help="Directory to save received files (default: ~/Downloads/LanDrop)",
    )
    parser.add_argument(
        "-p",
        "--port",
        type=int,
        default=DEFAULT_PORT,
        help=f"TCP port to listen on (default: {DEFAULT_PORT}, 0 for random port)",
    )
    parser.add_argument(
        "--host",
        type=str,
        default=None,
        help="Override the advertised LAN IP address (auto-detected by default)",
    )
    parser.add_argument(
        "--ttl",
        type=int,
        default=DEFAULT_TTL_SECONDS // 60,
        help="Session expiration timeout in minutes (default: 15, range: 1-240)",
    )
    parser.add_argument(
        "--max-size-mb",
        type=int,
        default=DEFAULT_MAX_FILE_SIZE // (1024 * 1024),
        help="Maximum allowed single file size in MiB (default: 10240 / 10 GiB)",
    )
    parser.add_argument(
        "--name",
        type=str,
        default="",
        help="Friendly device name shown to connecting devices (default: hostname)",
    )
    parser.add_argument(
        "--send",
        type=Path,
        nargs="+",
        default=[],
        help="One or more local files to immediately offer to the connected device",
    )
    parser.add_argument(
        "--allow-all-ips",
        action="store_true",
        help="Allow connections from any IP subnet (useful on multi-VLAN campus/office Wi-Fi)",
    )
    parser.add_argument(
        "--no-open",
        action="store_true",
        help="Do not automatically open the Host Dashboard in your browser",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"%(prog)s {__version__}",
    )
    return parser


def _print_banner(app: web.Application, config: AppConfig) -> None:
    manager = app[APP_MANAGER_KEY]
    session = manager.session
    peer_url = _peer_url(app, session.token)
    host_url = _host_url(app)
    adv_host = config.resolved_advertise_host()

    print()
    print("=" * 64)
    print(f"  LanDrop v{__version__} — Private Local-Network File Transfer")
    print("=" * 64)
    print()
    print(generate_qr_terminal(peer_url))
    print(f"  Scan QR or open on phone/computer : {peer_url}")
    print(f"  Verification code                 : {session.pairing_code}")
    print(f"  Host Dashboard (this computer)    : {host_url}")
    print(f"  Save directory                    : {config.save_dir}")
    print(f"  Session expires in                : {session.remaining_seconds() // 60} min")
    if config.initial_send_files:
        print(f"  Queued files to send              : {len(config.initial_send_files)}")
    if is_loopback_ip(adv_host):
        print()
        print("  [!] No LAN/Wi-Fi IP detected (showing 127.0.0.1).")
        print("      Connect to Wi-Fi or pass --host <your-lan-ip> so other devices can connect.")
    print()
    print("  Local-network-only · No accounts · No cloud · Press Ctrl+C to stop")
    print("=" * 64)
    print(flush=True)


async def _serve(config: AppConfig) -> None:
    app = create_app(config)
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()

    site = web.TCPSite(runner, host=config.bind_host, port=config.port)
    await site.start()

    # Capture the actual OS-assigned port (important when --port 0 is passed).
    actual_port = config.port
    if runner.addresses:
        actual_port = int(runner.addresses[0][1])
    app[APP_PORT_KEY] = actual_port

    _print_banner(app, config)

    if config.open_browser:
        try:
            webbrowser.open(_host_url(app))
        except Exception:
            pass

    stop_event = asyncio.Event()
    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        try:
            loop.add_signal_handler(sig, stop_event.set)
        except NotImplementedError:
            pass

    try:
        await stop_event.wait()
    finally:
        print("\nShutting down LanDrop and expiring active session...")
        app[APP_MANAGER_KEY].end_session()
        await runner.cleanup()


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    ttl_minutes = max(1, min(240, args.ttl))
    max_file_bytes = max(1, args.max_size_mb) * 1024 * 1024

    config = AppConfig(
        bind_host="0.0.0.0",
        advertise_host=args.host,
        port=args.port,
        save_dir=args.dir.expanduser().resolve(),
        session_ttl_seconds=ttl_minutes * 60,
        max_file_size_bytes=max_file_bytes,
        device_name=args.name,
        allow_non_local=args.allow_all_ips,
        open_browser=not args.no_open,
        initial_send_files=tuple(args.send),
    )

    try:
        asyncio.run(_serve(config))
    except FileNotFoundError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    except OSError as exc:
        print(f"Error starting server on port {config.port}: {exc}", file=sys.stderr)
        return 1
    except KeyboardInterrupt:
        return 0
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
