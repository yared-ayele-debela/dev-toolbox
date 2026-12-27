"""Async HTTP + SSE server for LanDrop with strict local-network and approval enforcement."""

from __future__ import annotations

import asyncio
import json
import mimetypes
import secrets
import time
import urllib.parse
from pathlib import Path
from typing import Any

from aiohttp import web

from .config import (
    AppConfig,
    UPLOAD_CHUNK_SIZE,
    detect_local_subnets,
    is_local_network_ip,
    is_loopback_ip,
)
from .models import TransferStatus
from .qr import generate_qr_svg
from .session_manager import (
    SessionError,
    SessionExpiredError,
    SessionManager,
    SessionNotFoundError,
)
from .storage import AtomicFileWriter, StorageError, resolve_unique_path, sanitize_filename

WEB_DIR = Path(__file__).parent / "web"
STATIC_DIR = WEB_DIR / "static"
HOST_COOKIE_NAME = "landrop_host_token"

APP_CONFIG_KEY = web.AppKey("config", AppConfig)
APP_MANAGER_KEY = web.AppKey("manager", SessionManager)
APP_PORT_KEY = web.AppKey("actual_port", int)


def _format_sse(event: str, data: dict[str, Any]) -> bytes:
    payload = json.dumps(data, separators=(",", ":"))
    return f"event: {event}\ndata: {payload}\n\n".encode("utf-8")


def _peer_url(app: web.Application, token: str) -> str:
    config = app[APP_CONFIG_KEY]
    port = app.get(APP_PORT_KEY, config.port)
    host = config.resolved_advertise_host()
    return f"http://{host}:{port}/s/{token}"


def _host_url(app: web.Application) -> str:
    config = app[APP_CONFIG_KEY]
    port = app.get(APP_PORT_KEY, config.port)
    manager = app[APP_MANAGER_KEY]
    return f"http://127.0.0.1:{port}/host?token={manager.host_token}"


def _build_host_state(app: web.Application) -> dict[str, Any]:
    config = app[APP_CONFIG_KEY]
    manager = app[APP_MANAGER_KEY]
    snapshot = manager.session_snapshot(include_paths=True)
    peer_url = _peer_url(app, manager.session.token)
    qr_svg = "" if snapshot["expired"] else generate_qr_svg(peer_url)
    return {
        "host_name": config.resolved_device_name(),
        "advertise_host": config.resolved_advertise_host(),
        "port": app.get(APP_PORT_KEY, config.port),
        "save_dir": str(config.save_dir),
        "max_file_size_bytes": config.max_file_size_bytes,
        "max_files_per_transfer": config.max_files_per_transfer,
        "peer_url": peer_url,
        "qr_svg": qr_svg,
        "session": snapshot,
    }


def _build_peer_state(app: web.Application, token: str) -> dict[str, Any]:
    config = app[APP_CONFIG_KEY]
    manager = app[APP_MANAGER_KEY]
    session = manager.validate_peer_token(token)
    return {
        "host_name": config.resolved_device_name(),
        "max_file_size_bytes": config.max_file_size_bytes,
        "max_files_per_transfer": config.max_files_per_transfer,
        "session": session.to_dict(include_token=False, include_paths=False),
    }


def _verify_host_request(request: web.Request) -> None:
    """Enforce that host control endpoints are only reachable from localhost with the host token."""
    remote = request.remote or ""
    if not is_loopback_ip(remote):
        raise SessionError(
            "Host controls are restricted to the local computer running LanDrop.",
            status_code=403,
        )
    manager = request.app[APP_MANAGER_KEY]
    provided = (
        request.headers.get("X-Host-Token")
        or request.cookies.get(HOST_COOKIE_NAME)
        or request.query.get("token")
        or ""
    )
    if not provided or not secrets.compare_digest(provided, manager.host_token):
        raise SessionError("Invalid or missing host authentication token.", status_code=403)


@web.middleware
async def local_network_middleware(request: web.Request, handler: web.Handler) -> web.StreamResponse:
    config = request.app[APP_CONFIG_KEY]
    remote = request.remote or ""
    if not config.allow_non_local and remote:
        local_subnets = detect_local_subnets()
        if not is_local_network_ip(remote, extra_subnets=local_subnets):
            return web.json_response(
                {
                    "error": (
                        f"LanDrop is local-network-only and blocked IP {remote} because it is "
                        "outside your detected Wi-Fi/LAN subnet. If your phone is on another "
                        "campus/corporate VLAN, restart LanDrop with --allow-all-ips."
                    ),
                    "code": 403,
                },
                status=403,
            )
    return await handler(request)


@web.middleware
async def error_and_headers_middleware(
    request: web.Request, handler: web.Handler
) -> web.StreamResponse:
    try:
        response = await handler(request)
    except SessionError as exc:
        response = web.json_response(
            {"error": exc.message, "code": exc.status_code},
            status=exc.status_code,
        )
    except web.HTTPException as exc:
        _apply_security_headers(request, exc)
        raise

    _apply_security_headers(request, response)
    return response


def _apply_security_headers(request: web.Request, response: web.StreamResponse) -> None:
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; "
        "script-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    )
    if request.path.startswith("/api/") or request.path in ("/", "/host") or request.path.startswith("/s/"):
        response.headers.setdefault("Cache-Control", "no-store")
    elif request.path.startswith("/static/"):
        response.headers.setdefault("Cache-Control", "no-cache")


# ---- HTML page handlers ----

async def handle_root(request: web.Request) -> web.StreamResponse:
    remote = request.remote or ""
    manager = request.app[APP_MANAGER_KEY]
    cookie_token = request.cookies.get(HOST_COOKIE_NAME, "")
    if is_loopback_ip(remote) and cookie_token and secrets.compare_digest(cookie_token, manager.host_token):
        raise web.HTTPFound("/host")
    return web.Response(
        text=(
            "LanDrop — Local-Network File Transfer.\n"
            "Scan the QR code on the host computer to open your private transfer session."
        ),
        status=403,
        content_type="text/plain",
    )


async def handle_host_page(request: web.Request) -> web.StreamResponse:
    remote = request.remote or ""
    if not is_loopback_ip(remote):
        return web.Response(
            text="Host dashboard is only accessible on the computer running LanDrop.",
            status=403,
            content_type="text/plain",
        )

    manager = request.app[APP_MANAGER_KEY]
    query_token = request.query.get("token", "")
    if query_token:
        if not secrets.compare_digest(query_token, manager.host_token):
            return web.Response(text="Invalid host token.", status=403, content_type="text/plain")
        resp = web.HTTPFound("/host")
        resp.set_cookie(
            HOST_COOKIE_NAME,
            manager.host_token,
            httponly=True,
            samesite="Strict",
            path="/",
        )
        raise resp

    cookie_token = request.cookies.get(HOST_COOKIE_NAME, "")
    if not cookie_token or not secrets.compare_digest(cookie_token, manager.host_token):
        return web.Response(
            text="Open the host dashboard URL printed in the LanDrop terminal.",
            status=403,
            content_type="text/plain",
        )

    return web.FileResponse(WEB_DIR / "host.html")


async def handle_peer_page(request: web.Request) -> web.StreamResponse:
    token = request.match_info["token"]
    manager = request.app[APP_MANAGER_KEY]
    try:
        manager.validate_peer_token(token)
    except SessionExpiredError:
        return web.Response(
            text=(WEB_DIR / "expired.html").read_text(encoding="utf-8"),
            status=410,
            content_type="text/html",
        )
    except SessionNotFoundError:
        return web.Response(
            text=(WEB_DIR / "expired.html").read_text(encoding="utf-8"),
            status=404,
            content_type="text/html",
        )
    return web.FileResponse(WEB_DIR / "peer.html")


# ---- Host API handlers ----

async def handle_host_state(request: web.Request) -> web.Response:
    _verify_host_request(request)
    return web.json_response(_build_host_state(request.app))


async def handle_host_new_session(request: web.Request) -> web.Response:
    _verify_host_request(request)
    ttl_seconds: int | None = None
    if request.can_read_body:
        try:
            body = await request.json()
            if isinstance(body, dict) and "ttl_seconds" in body:
                ttl_seconds = int(body["ttl_seconds"])
        except Exception:
            pass
    manager = request.app[APP_MANAGER_KEY]
    manager.create_session(ttl_seconds=ttl_seconds)
    return web.json_response(_build_host_state(request.app))


async def handle_host_extend_session(request: web.Request) -> web.Response:
    _verify_host_request(request)
    extra_seconds = 600
    if request.can_read_body:
        try:
            body = await request.json()
            if isinstance(body, dict) and "extra_seconds" in body:
                extra_seconds = int(body["extra_seconds"])
        except Exception:
            pass
    manager = request.app[APP_MANAGER_KEY]
    manager.extend_session(extra_seconds=extra_seconds)
    return web.json_response(_build_host_state(request.app))


async def handle_host_end_session(request: web.Request) -> web.Response:
    _verify_host_request(request)
    manager = request.app[APP_MANAGER_KEY]
    manager.end_session()
    return web.json_response(_build_host_state(request.app))


async def handle_host_approve_transfer(request: web.Request) -> web.Response:
    _verify_host_request(request)
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.approve_transfer(transfer_id)
    print(f"  [approved] Transfer {transfer.id} from {transfer.sender_name} ({len(transfer.files)} file(s))", flush=True)
    return web.json_response({"transfer": transfer.to_dict(include_paths=True)})


async def handle_host_decline_transfer(request: web.Request) -> web.Response:
    _verify_host_request(request)
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.decline_transfer(transfer_id)
    return web.json_response({"transfer": transfer.to_dict(include_paths=True)})


async def handle_host_cancel_transfer(request: web.Request) -> web.Response:
    _verify_host_request(request)
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.cancel_transfer(transfer_id, reason="Cancelled by host.")
    return web.json_response({"transfer": transfer.to_dict(include_paths=True)})


async def handle_host_create_offer(request: web.Request) -> web.Response:
    """Stream files selected on the Host Dashboard into the session staging dir and offer to peers."""
    _verify_host_request(request)
    config = request.app[APP_CONFIG_KEY]
    manager = request.app[APP_MANAGER_KEY]
    # Validate active session before staging any bytes.
    manager.validate_peer_token(manager.session.token)

    reader = await request.multipart()
    staged_specs: list[dict[str, Any]] = []
    staged_paths: list[Path] = []
    stage_dir = manager.staging_dir

    try:
        while True:
            part = await reader.next()
            if part is None:
                break
            if part.name != "files":
                continue
            if len(staged_specs) >= config.max_files_per_transfer:
                raise SessionError(
                    f"Too many files (maximum {config.max_files_per_transfer}).",
                    status_code=400,
                )

            raw_name = part.filename or "unnamed_file"
            safe_name = sanitize_filename(raw_name)
            mime_type = part.headers.get("Content-Type") or mimetypes.guess_type(safe_name)[0] or "application/octet-stream"
            writer = AtomicFileWriter(
                stage_dir,
                safe_name,
                expected_size=None,
                max_size=config.max_file_size_bytes,
            )
            try:
                while True:
                    chunk = await part.read_chunk(UPLOAD_CHUNK_SIZE)
                    if not chunk:
                        break
                    await asyncio.to_thread(writer.write, chunk)
                final_path, _digest = await asyncio.to_thread(writer.commit)
            except StorageError as exc:
                writer.abort()
                raise SessionError(str(exc), status_code=413) from exc
            except Exception:
                writer.abort()
                raise

            staged_paths.append(final_path)
            staged_specs.append(
                {
                    "source_path": str(final_path),
                    "name": raw_name,
                    "mime_type": mime_type,
                    "is_staged_temp": True,
                }
            )
    except Exception:
        for path in staged_paths:
            try:
                path.unlink(missing_ok=True)
            except OSError:
                pass
        raise

    if not staged_specs:
        raise SessionError("No files were provided to send.", status_code=400)

    transfer = manager.create_host_offer(staged_specs)
    return web.json_response({"transfer": transfer.to_dict(include_paths=True)}, status=201)


async def handle_host_events(request: web.Request) -> web.StreamResponse:
    _verify_host_request(request)
    manager = request.app[APP_MANAGER_KEY]
    queue, unsubscribe = manager.subscribe_host()

    response = web.StreamResponse(
        status=200,
        headers={
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
    await response.prepare(request)

    try:
        await response.write(_format_sse("state", _build_host_state(request.app)))
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=15.0)
                event_name = item["event"]
                payload = item["data"]
                if event_name == "session_created":
                    payload = _build_host_state(request.app)
                await response.write(_format_sse(event_name, payload))
            except asyncio.TimeoutError:
                await response.write(b": keepalive\n\n")
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        unsubscribe()

    return response


# ---- Peer API handlers ----

async def handle_peer_state(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    return web.json_response(_build_peer_state(request.app, token))


async def handle_peer_request_transfer(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    manager = request.app[APP_MANAGER_KEY]
    try:
        body = await request.json()
    except Exception as exc:
        raise SessionError("Invalid JSON request body.", status_code=400) from exc

    if not isinstance(body, dict):
        raise SessionError("Expected a JSON object.", status_code=400)

    sender_name = str(body.get("sender_name") or "Remote Device")
    files_meta = body.get("files")
    if not isinstance(files_meta, list):
        raise SessionError("Expected 'files' to be a list.", status_code=400)

    transfer = manager.request_peer_transfer(
        token,
        sender_name=sender_name,
        sender_ip=request.remote or "unknown",
        files_meta=files_meta,
    )
    print(
        f"  [request]  {transfer.sender_name} ({transfer.sender_ip}) wants to send "
        f"{len(transfer.files)} file(s) ({transfer.total_bytes} bytes) — awaiting approval",
        flush=True,
    )
    return web.json_response({"transfer": transfer.to_dict(include_paths=False)}, status=201)


async def handle_peer_upload_file(request: web.Request) -> web.Response:
    """Stream a single approved file from the remote peer straight to disk."""
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    file_id = request.match_info["file_id"]
    config = request.app[APP_CONFIG_KEY]
    manager = request.app[APP_MANAGER_KEY]

    transfer, file_item = manager.ensure_upload_allowed(token, transfer_id, file_id)
    print(
        f"  [upload]   Receiving '{file_item.safe_name}' ({file_item.size} bytes) from {transfer.sender_ip}...",
        flush=True,
    )

    writer = AtomicFileWriter(
        config.save_dir,
        file_item.safe_name,
        expected_size=file_item.size,
        max_size=config.max_file_size_bytes,
    )
    cancel_event = asyncio.Event()
    unregister_cancel = manager.register_cancel_hook(transfer.id, cancel_event.set)

    try:
        async for chunk in request.content.iter_chunked(UPLOAD_CHUNK_SIZE):
            if cancel_event.is_set() or manager.is_expired_token(token):
                writer.abort()
                if transfer.status == TransferStatus.EXPIRED or manager.is_expired_token(token):
                    raise SessionExpiredError("Session expired during file upload.")
                raise SessionError("Transfer was cancelled.", status_code=409)

            await asyncio.to_thread(writer.write, chunk)
            manager.record_file_progress(transfer, file_item, writer.bytes_written)

        if cancel_event.is_set() or manager.is_expired_token(token):
            writer.abort()
            if transfer.status == TransferStatus.EXPIRED or manager.is_expired_token(token):
                raise SessionExpiredError("Session expired during file upload.")
            raise SessionError("Transfer was cancelled.", status_code=409)

        final_path, sha256_hex = await asyncio.to_thread(writer.commit)
        manager.mark_file_completed(
            transfer,
            file_item,
            sha256=sha256_hex,
            saved_path=str(final_path),
        )
        print(f"  [saved]    {final_path} (SHA-256: {sha256_hex[:12]}...)", flush=True)
        return web.json_response(
            {
                "file": file_item.to_dict(include_paths=False),
                "transfer": transfer.to_dict(include_paths=False),
            }
        )
    except SessionError:
        writer.abort()
        raise
    except StorageError as exc:
        writer.abort()
        manager.mark_file_failed(transfer, file_item, str(exc))
        raise SessionError(str(exc), status_code=400) from exc
    except (asyncio.CancelledError, ConnectionResetError) as exc:
        writer.abort()
        if transfer.status not in (TransferStatus.CANCELLED, TransferStatus.EXPIRED):
            manager.mark_file_failed(transfer, file_item, "Connection lost during upload.")
        raise SessionError("Connection lost during upload.", status_code=499) from exc
    except Exception as exc:
        writer.abort()
        manager.mark_file_failed(transfer, file_item, f"Upload failed: {exc}")
        raise SessionError(f"Upload failed: {exc}", status_code=500) from exc
    finally:
        unregister_cancel()


async def handle_peer_accept_offer(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.accept_host_offer(token, transfer_id)
    return web.json_response({"transfer": transfer.to_dict(include_paths=False)})


async def handle_peer_decline_offer(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.decline_host_offer(token, transfer_id)
    return web.json_response({"transfer": transfer.to_dict(include_paths=False)})


async def handle_peer_cancel_transfer(request: web.Request) -> web.Response:
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    transfer = manager.cancel_transfer(
        transfer_id, token=token, reason="Cancelled by sending device."
    )
    return web.json_response({"transfer": transfer.to_dict(include_paths=False)})


async def handle_peer_fail_transfer(request: web.Request) -> web.Response:
    """Allow the sending peer to report a client-side upload error so status never stays stuck."""
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    manager = request.app[APP_MANAGER_KEY]
    reason = "Upload failed on sending device."
    if request.can_read_body:
        try:
            body = await request.json()
            if isinstance(body, dict) and body.get("error"):
                reason = str(body["error"]).strip()[:240]
        except Exception:
            pass

    session = manager.validate_peer_token(token)
    transfer = session.transfers.get(transfer_id)
    if transfer is None:
        raise SessionError("Transfer not found.", status_code=404)
    if transfer.status not in (
        TransferStatus.COMPLETED,
        TransferStatus.DECLINED,
        TransferStatus.CANCELLED,
        TransferStatus.EXPIRED,
        TransferStatus.FAILED,
    ):
        target_file = next(
            (f for f in transfer.files if f.status.value in ("transferring", "pending")),
            transfer.files[0] if transfer.files else None,
        )
        if target_file is not None:
            manager.mark_file_failed(transfer, target_file, reason)
        print(f"  [error]    Transfer {transfer.id} failed on peer: {reason}", flush=True)
    return web.json_response({"transfer": transfer.to_dict(include_paths=False)})


async def handle_peer_download_file(request: web.Request) -> web.StreamResponse:
    """Stream an approved host-to-peer file to the remote device while tracking progress."""
    token = request.match_info["token"]
    transfer_id = request.match_info["transfer_id"]
    file_id = request.match_info["file_id"]
    manager = request.app[APP_MANAGER_KEY]

    transfer, file_item = manager.ensure_download_allowed(token, transfer_id, file_id)
    source_path = Path(file_item.source_path or "")
    file_size = source_path.stat().st_size
    file_item.size = file_size

    encoded_name = urllib.parse.quote(file_item.safe_name)
    ascii_fallback = file_item.safe_name.encode("ascii", "ignore").decode("ascii") or "download"
    headers = {
        "Content-Type": file_item.mime_type or "application/octet-stream",
        "Content-Length": str(file_size),
        "Content-Disposition": (
            f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{encoded_name}'
        ),
        "Cache-Control": "no-store",
    }

    response = web.StreamResponse(status=200, headers=headers)
    await response.prepare(request)

    cancel_event = asyncio.Event()
    unregister_cancel = manager.register_cancel_hook(transfer.id, cancel_event.set)
    bytes_sent = 0

    try:
        with open(source_path, "rb") as fp:
            while True:
                if cancel_event.is_set() or manager.is_expired_token(token):
                    break
                chunk = await asyncio.to_thread(fp.read, UPLOAD_CHUNK_SIZE)
                if not chunk:
                    break
                await response.write(chunk)
                bytes_sent += len(chunk)
                manager.record_file_progress(transfer, file_item, bytes_sent)

        if bytes_sent == file_size and not cancel_event.is_set():
            manager.mark_file_completed(transfer, file_item)
        elif not cancel_event.is_set():
            manager.mark_file_failed(transfer, file_item, "Download interrupted before completion.")
    except (asyncio.CancelledError, ConnectionResetError):
        if transfer.status not in (TransferStatus.CANCELLED, TransferStatus.EXPIRED):
            manager.mark_file_failed(transfer, file_item, "Connection lost during download.")
    finally:
        unregister_cancel()

    try:
        await response.write_eof()
    except Exception:
        pass
    return response


async def handle_peer_events(request: web.Request) -> web.StreamResponse:
    token = request.match_info["token"]
    manager = request.app[APP_MANAGER_KEY]
    queue, unsubscribe = manager.subscribe_peer(token)

    peer_id = secrets.token_hex(6)
    peer_name = request.query.get("name", "Remote Device")
    manager.register_peer(token, peer_id, peer_name, request.remote or "unknown")

    response = web.StreamResponse(
        status=200,
        headers={
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
    await response.prepare(request)

    try:
        await response.write(_format_sse("state", _build_peer_state(request.app, token)))
        while True:
            try:
                item = await asyncio.wait_for(queue.get(), timeout=15.0)
                await response.write(_format_sse(item["event"], item["data"]))
                if item["event"] == "session_expired":
                    break
            except asyncio.TimeoutError:
                if manager.is_expired_token(token):
                    await response.write(
                        _format_sse("session_expired", {"reason": "Session expired automatically."})
                    )
                    break
                await response.write(b": keepalive\n\n")
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        unsubscribe()
        manager.unregister_peer(token, peer_id)

    return response


# ---- App factory ----

def create_app(config: AppConfig) -> web.Application:
    """Create and wire the aiohttp Application for LanDrop."""
    config.save_dir.mkdir(parents=True, exist_ok=True)
    manager = SessionManager(config)

    # Register any initial CLI --send files as a ready offer for the first session.
    if config.initial_send_files:
        specs = []
        for path in config.initial_send_files:
            resolved = path.expanduser().resolve()
            if not resolved.is_file():
                raise FileNotFoundError(f"File to send does not exist: {path}")
            mime_type = mimetypes.guess_type(resolved.name)[0] or "application/octet-stream"
            specs.append(
                {
                    "source_path": str(resolved),
                    "name": resolved.name,
                    "mime_type": mime_type,
                    "is_staged_temp": False,
                }
            )
        manager.create_host_offer(specs)

    app = web.Application(
        client_max_size=0,  # Streaming endpoints enforce exact per-file limits themselves.
        middlewares=[local_network_middleware, error_and_headers_middleware],
    )
    app[APP_CONFIG_KEY] = config
    app[APP_MANAGER_KEY] = manager
    app[APP_PORT_KEY] = config.port

    # Lifecycle hooks
    async def on_startup(application: web.Application) -> None:
        application[APP_MANAGER_KEY].start_reaper()

    async def on_cleanup(application: web.Application) -> None:
        await application[APP_MANAGER_KEY].stop_reaper()

    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)

    # Routes
    app.router.add_get("/", handle_root)
    app.router.add_get("/host", handle_host_page)
    app.router.add_get("/s/{token}", handle_peer_page)
    app.router.add_static("/static", STATIC_DIR, show_index=False)

    # Host API
    app.router.add_get("/api/host/state", handle_host_state)
    app.router.add_post("/api/host/session/new", handle_host_new_session)
    app.router.add_post("/api/host/session/extend", handle_host_extend_session)
    app.router.add_post("/api/host/session/end", handle_host_end_session)
    app.router.add_post("/api/host/transfers/{transfer_id}/approve", handle_host_approve_transfer)
    app.router.add_post("/api/host/transfers/{transfer_id}/decline", handle_host_decline_transfer)
    app.router.add_post("/api/host/transfers/{transfer_id}/cancel", handle_host_cancel_transfer)
    app.router.add_post("/api/host/offers", handle_host_create_offer)
    app.router.add_get("/api/host/events", handle_host_events)

    # Peer API
    app.router.add_get("/api/s/{token}/state", handle_peer_state)
    app.router.add_post("/api/s/{token}/transfers", handle_peer_request_transfer)
    app.router.add_put(
        "/api/s/{token}/transfers/{transfer_id}/files/{file_id}",
        handle_peer_upload_file,
    )
    app.router.add_post(
        "/api/s/{token}/transfers/{transfer_id}/files/{file_id}",
        handle_peer_upload_file,
    )
    app.router.add_post(
        "/api/s/{token}/transfers/{transfer_id}/accept",
        handle_peer_accept_offer,
    )
    app.router.add_post(
        "/api/s/{token}/transfers/{transfer_id}/decline",
        handle_peer_decline_offer,
    )
    app.router.add_post(
        "/api/s/{token}/transfers/{transfer_id}/cancel",
        handle_peer_cancel_transfer,
    )
    app.router.add_post(
        "/api/s/{token}/transfers/{transfer_id}/fail",
        handle_peer_fail_transfer,
    )
    app.router.add_get(
        "/api/s/{token}/transfers/{transfer_id}/files/{file_id}",
        handle_peer_download_file,
    )
    app.router.add_get("/api/s/{token}/events", handle_peer_events)

    return app
