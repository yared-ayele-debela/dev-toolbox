"""Session lifecycle, auto-expiration, transfer approval state machine, and SSE pub/sub."""

from __future__ import annotations

import asyncio
import secrets
import time
from collections import deque
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

from .config import (
    AppConfig,
    MAX_TTL_SECONDS,
    MIN_TTL_SECONDS,
)
from .models import (
    FileStatus,
    Session,
    TERMINAL_TRANSFER_STATUSES,
    Transfer,
    TransferDirection,
    TransferFile,
    TransferStatus,
)
from .storage import (
    create_staging_dir,
    remove_path_safely,
    sanitize_filename,
)


class SessionError(Exception):
    """Base error for session and transfer state violations."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


class SessionExpiredError(SessionError):
    def __init__(self, message: str = "This transfer session has expired.") -> None:
        super().__init__(message, status_code=410)


class SessionNotFoundError(SessionError):
    def __init__(self, message: str = "Transfer session not found.") -> None:
        super().__init__(message, status_code=404)


class ApprovalRequiredError(SessionError):
    def __init__(self, message: str = "Transfer has not been approved yet.") -> None:
        super().__init__(message, status_code=403)


@dataclass(eq=False)
class _Subscriber:
    queue: asyncio.Queue[dict[str, Any]]
    role: str  # "host" or "peer"
    session_token: str | None = None


def _generate_pairing_code() -> str:
    digits = f"{secrets.randbelow(1_000_000):06d}"
    return f"{digits[:3]}-{digits[3:]}"


class SessionManager:
    """Coordinates ephemeral sessions, approval workflows, and real-time event fan-out."""

    def __init__(self, config: AppConfig) -> None:
        self.config = config
        self.host_token: str = secrets.token_urlsafe(32)
        self._session: Session | None = None
        self._expired_tokens: deque[str] = deque(maxlen=64)
        self._subscribers: set[_Subscriber] = set()
        self._cancel_hooks: dict[str, list[Callable[[], None]]] = {}
        self._staging_dir: Path | None = None
        self._last_progress_emit: dict[str, float] = {}
        self._reaper_task: asyncio.Task[None] | None = None
        self.create_session(ttl_seconds=config.session_ttl_seconds)

    @property
    def session(self) -> Session:
        assert self._session is not None
        return self._session

    @property
    def staging_dir(self) -> Path:
        if self._staging_dir is None or not self._staging_dir.exists():
            self._staging_dir = create_staging_dir()
        return self._staging_dir

    def start_reaper(self, interval_seconds: float = 1.0) -> None:
        if self._reaper_task is None or self._reaper_task.done():
            self._reaper_task = asyncio.create_task(self._reaper_loop(interval_seconds))

    async def stop_reaper(self) -> None:
        if self._reaper_task is not None:
            self._reaper_task.cancel()
            try:
                await self._reaper_task
            except asyncio.CancelledError:
                pass
            self._reaper_task = None
        self._cleanup_staging()

    async def _reaper_loop(self, interval_seconds: float) -> None:
        while True:
            await asyncio.sleep(interval_seconds)
            self.check_expiration()

    def create_session(self, ttl_seconds: int | None = None) -> Session:
        """Start a fresh session, immediately invalidating any previous session."""
        if self._session is not None and not self._session.ended:
            self._expire_current_session(reason="A new session was created by the host.")

        ttl = self.config.session_ttl_seconds if ttl_seconds is None else ttl_seconds
        ttl = max(MIN_TTL_SECONDS, min(MAX_TTL_SECONDS, int(ttl)))
        now = time.time()

        self._cleanup_staging()
        self._staging_dir = create_staging_dir()

        new_session = Session(
            id=secrets.token_hex(8),
            token=secrets.token_urlsafe(18),
            pairing_code=_generate_pairing_code(),
            created_at=now,
            expires_at=now + ttl,
        )
        self._session = new_session
        self._emit_host("session_created", self.session_snapshot(include_paths=True))
        return new_session

    def extend_session(self, extra_seconds: int = 600) -> Session:
        """Extend the active session TTL."""
        session = self._require_active_session()
        now = time.time()
        new_expiry = min(now + MAX_TTL_SECONDS, max(session.expires_at, now) + max(60, extra_seconds))
        session.expires_at = new_expiry
        self._emit_both(
            "session_updated",
            host_data=self.session_snapshot(include_paths=True),
            peer_data=self.session_snapshot(include_paths=False),
        )
        return session

    def end_session(self) -> Session:
        """Manually terminate the current session immediately."""
        if self._session is not None and not self._session.ended:
            self._expire_current_session(reason="Session ended by the host.")
        return self.session

    def check_expiration(self, now: float | None = None) -> bool:
        """Expire the active session if its TTL has elapsed. Returns True if newly expired."""
        if self._session is None or self._session.ended:
            return False
        current = time.time() if now is None else now
        if current >= self._session.expires_at:
            self._expire_current_session(reason="Session expired automatically.")
            return True
        return False

    def _expire_current_session(self, reason: str) -> None:
        session = self._session
        if session is None or session.ended:
            return
        session.ended = True
        self._expired_tokens.append(session.token)
        now = time.time()

        for transfer in session.transfers.values():
            if transfer.status not in TERMINAL_TRANSFER_STATUSES:
                transfer.status = TransferStatus.EXPIRED
                transfer.error = reason
                transfer.updated_at = now
                for item in transfer.files:
                    if item.status in (FileStatus.PENDING, FileStatus.TRANSFERRING):
                        item.status = FileStatus.CANCELLED
                        item.error = reason
                self._trigger_cancel_hooks(transfer.id)

        self._cleanup_staging()
        self._emit_host(
            "session_expired",
            {
                "reason": reason,
                "session": session.to_dict(include_token=True, include_paths=True),
            },
        )
        self._emit_peers(
            session.token,
            "session_expired",
            {
                "reason": reason,
                "session": session.to_dict(include_token=False, include_paths=False),
            },
        )

    def _cleanup_staging(self) -> None:
        if self._staging_dir is not None:
            remove_path_safely(self._staging_dir)
            self._staging_dir = None

    def validate_peer_token(self, token: str) -> Session:
        """Return active session for token, or raise SessionExpiredError / SessionNotFoundError."""
        self.check_expiration()
        session = self._session
        if session is not None and secrets.compare_digest(session.token, token):
            if session.is_expired():
                raise SessionExpiredError()
            return session
        if token in self._expired_tokens:
            raise SessionExpiredError()
        raise SessionNotFoundError()

    def is_expired_token(self, token: str) -> bool:
        self.check_expiration()
        if self._session is not None and secrets.compare_digest(self._session.token, token):
            return self._session.is_expired()
        return token in self._expired_tokens

    def _require_active_session(self) -> Session:
        self.check_expiration()
        session = self.session
        if session.is_expired():
            raise SessionExpiredError()
        return session

    def session_snapshot(self, *, include_paths: bool = False) -> dict[str, Any]:
        self.check_expiration()
        return self.session.to_dict(include_token=include_paths, include_paths=include_paths)

    # ---- Peer presence ----

    def register_peer(self, token: str, peer_id: str, name: str, ip: str) -> None:
        session = self.validate_peer_token(token)
        session.connected_peers[peer_id] = {
            "id": peer_id,
            "name": (name or "Remote Device").strip()[:64],
            "ip": ip,
            "connected_at": time.time(),
        }
        self._emit_host("peers_updated", {"connected_peers": list(session.connected_peers.values())})

    def unregister_peer(self, token: str, peer_id: str) -> None:
        if self._session is not None and secrets.compare_digest(self._session.token, token):
            if peer_id in self._session.connected_peers:
                self._session.connected_peers.pop(peer_id, None)
                self._emit_host(
                    "peers_updated",
                    {"connected_peers": list(self._session.connected_peers.values())},
                )

    # ---- Peer -> Host transfer workflow ----

    def request_peer_transfer(
        self,
        token: str,
        *,
        sender_name: str,
        sender_ip: str,
        files_meta: list[dict[str, Any]],
    ) -> Transfer:
        """Create an incoming transfer proposal requiring explicit host approval."""
        session = self.validate_peer_token(token)
        if not files_meta:
            raise SessionError("Select at least one file to transfer.", status_code=400)
        if len(files_meta) > self.config.max_files_per_transfer:
            raise SessionError(
                f"Too many files in one transfer (maximum {self.config.max_files_per_transfer}).",
                status_code=400,
            )

        transfer_files: list[TransferFile] = []
        for entry in files_meta:
            raw_name = str(entry.get("name", "")).strip()
            try:
                size = int(entry.get("size", -1))
            except (TypeError, ValueError) as exc:
                raise SessionError("Invalid file size.", status_code=400) from exc
            if size < 0:
                raise SessionError("File size cannot be negative.", status_code=400)
            if size > self.config.max_file_size_bytes:
                raise SessionError(
                    f"File '{sanitize_filename(raw_name)}' exceeds the maximum limit "
                    f"({self.config.max_file_size_bytes} bytes).",
                    status_code=413,
                )
            mime_type = str(entry.get("mime_type") or "application/octet-stream")[:128]
            transfer_files.append(
                TransferFile(
                    id=secrets.token_hex(8),
                    original_name=raw_name or "unnamed_file",
                    safe_name=sanitize_filename(raw_name),
                    size=size,
                    mime_type=mime_type,
                )
            )

        clean_sender = (sender_name or "Remote Device").strip()[:64] or "Remote Device"
        transfer = Transfer(
            id=secrets.token_hex(8),
            session_id=session.id,
            direction=TransferDirection.PEER_TO_HOST,
            sender_name=clean_sender,
            sender_ip=sender_ip,
            status=TransferStatus.PENDING_APPROVAL,
            files=transfer_files,
        )
        session.transfers[transfer.id] = transfer
        self._emit_transfer("transfer_requested", transfer, session.token)
        return transfer

    def approve_transfer(self, transfer_id: str) -> Transfer:
        """Host approves a pending incoming peer transfer."""
        session = self._require_active_session()
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.PEER_TO_HOST:
            raise SessionError("Only incoming peer transfers can be approved by the host.", 400)
        if transfer.status != TransferStatus.PENDING_APPROVAL:
            raise SessionError(
                f"Transfer cannot be approved in state '{transfer.status.value}'.", 409
            )
        transfer.status = TransferStatus.APPROVED
        transfer.updated_at = time.time()
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer

    def decline_transfer(self, transfer_id: str, reason: str = "Declined by host.") -> Transfer:
        """Host declines a pending incoming peer transfer."""
        session = self._require_active_session()
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.PEER_TO_HOST:
            raise SessionError("Only incoming peer transfers can be declined by the host.", 400)
        if transfer.status != TransferStatus.PENDING_APPROVAL:
            raise SessionError(
                f"Transfer cannot be declined in state '{transfer.status.value}'.", 409
            )
        now = time.time()
        transfer.status = TransferStatus.DECLINED
        transfer.error = reason
        transfer.updated_at = now
        for item in transfer.files:
            item.status = FileStatus.CANCELLED
            item.error = reason
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer

    def ensure_upload_allowed(self, token: str, transfer_id: str, file_id: str) -> tuple[Transfer, TransferFile]:
        """Verify session is active, transfer was explicitly approved, and file is ready."""
        session = self.validate_peer_token(token)
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.PEER_TO_HOST:
            raise SessionError("Invalid transfer direction for upload.", 400)
        if transfer.status == TransferStatus.PENDING_APPROVAL:
            raise ApprovalRequiredError("Waiting for host approval before uploading.")
        if transfer.status not in (TransferStatus.APPROVED, TransferStatus.TRANSFERRING):
            raise SessionError(
                f"Upload not allowed while transfer is '{transfer.status.value}'.", 409
            )
        file_item = transfer.get_file(file_id)
        if file_item is None:
            raise SessionError("File not found in transfer.", 404)
        if file_item.status == FileStatus.COMPLETED:
            raise SessionError("File has already been uploaded.", 409)
        if file_item.status == FileStatus.TRANSFERRING:
            raise SessionError("File upload is already in progress.", 409)

        now = time.time()
        if transfer.started_at is None:
            transfer.started_at = now
        transfer.status = TransferStatus.TRANSFERRING
        transfer.updated_at = now
        file_item.status = FileStatus.TRANSFERRING
        file_item.bytes_transferred = 0
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer, file_item

    # ---- Host -> Peer transfer workflow ----

    def create_host_offer(
        self,
        files_spec: list[dict[str, Any]],
        *,
        sender_name: str | None = None,
    ) -> Transfer:
        """Register one or more host files to offer to the connected peer (peer must approve)."""
        session = self._require_active_session()
        if not files_spec:
            raise SessionError("Provide at least one file to send.", 400)

        transfer_files: list[TransferFile] = []
        for entry in files_spec:
            path = Path(entry["source_path"])
            if not path.is_file():
                raise SessionError(f"File not found: {path}", 404)
            size = path.stat().st_size
            raw_name = str(entry.get("name") or path.name)
            transfer_files.append(
                TransferFile(
                    id=secrets.token_hex(8),
                    original_name=raw_name,
                    safe_name=sanitize_filename(raw_name),
                    size=size,
                    mime_type=str(entry.get("mime_type") or "application/octet-stream"),
                    source_path=str(path),
                    is_staged_temp=bool(entry.get("is_staged_temp", False)),
                )
            )

        transfer = Transfer(
            id=secrets.token_hex(8),
            session_id=session.id,
            direction=TransferDirection.HOST_TO_PEER,
            sender_name=sender_name or self.config.resolved_device_name(),
            sender_ip="127.0.0.1",
            status=TransferStatus.PENDING_APPROVAL,
            files=transfer_files,
        )
        session.transfers[transfer.id] = transfer
        self._emit_transfer("transfer_requested", transfer, session.token)
        return transfer

    def accept_host_offer(self, token: str, transfer_id: str) -> Transfer:
        """Peer approves an incoming offer from the host."""
        session = self.validate_peer_token(token)
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.HOST_TO_PEER:
            raise SessionError("Only host offers can be accepted by the peer.", 400)
        if transfer.status not in (TransferStatus.PENDING_APPROVAL, TransferStatus.APPROVED):
            raise SessionError(
                f"Transfer cannot be accepted in state '{transfer.status.value}'.", 409
            )
        transfer.status = TransferStatus.APPROVED
        transfer.updated_at = time.time()
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer

    def decline_host_offer(self, token: str, transfer_id: str) -> Transfer:
        """Peer declines an incoming offer from the host."""
        session = self.validate_peer_token(token)
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.HOST_TO_PEER:
            raise SessionError("Only host offers can be declined by the peer.", 400)
        if transfer.status != TransferStatus.PENDING_APPROVAL:
            raise SessionError(
                f"Transfer cannot be declined in state '{transfer.status.value}'.", 409
            )
        now = time.time()
        transfer.status = TransferStatus.DECLINED
        transfer.error = "Declined by receiving device."
        transfer.updated_at = now
        for item in transfer.files:
            item.status = FileStatus.CANCELLED
            item.error = transfer.error
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer

    def ensure_download_allowed(self, token: str, transfer_id: str, file_id: str) -> tuple[Transfer, TransferFile]:
        """Verify session is active and peer approved this host-to-peer offer before streaming."""
        session = self.validate_peer_token(token)
        transfer = self._get_transfer(session, transfer_id)
        if transfer.direction != TransferDirection.HOST_TO_PEER:
            raise SessionError("Invalid transfer direction for download.", 400)
        if transfer.status == TransferStatus.PENDING_APPROVAL:
            raise ApprovalRequiredError("Approve the incoming transfer before downloading.")
        if transfer.status not in (
            TransferStatus.APPROVED,
            TransferStatus.TRANSFERRING,
            TransferStatus.COMPLETED,
        ):
            raise SessionError(
                f"Download not allowed while transfer is '{transfer.status.value}'.", 409
            )
        file_item = transfer.get_file(file_id)
        if file_item is None or not file_item.source_path:
            raise SessionError("File not found in transfer.", 404)
        if not Path(file_item.source_path).is_file():
            raise SessionError("Source file is no longer available on the host.", 410)

        now = time.time()
        if transfer.started_at is None:
            transfer.started_at = now
        if transfer.status != TransferStatus.COMPLETED:
            transfer.status = TransferStatus.TRANSFERRING
        transfer.updated_at = now
        file_item.status = FileStatus.TRANSFERRING
        file_item.bytes_transferred = 0
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer, file_item

    # ---- Progress, completion, failure, cancellation ----

    def record_file_progress(self, transfer: Transfer, file_item: TransferFile, bytes_transferred: int) -> None:
        file_item.bytes_transferred = bytes_transferred
        now = time.time()
        transfer.updated_at = now

        last = self._last_progress_emit.get(transfer.id, 0.0)
        if now - last >= 0.12 or bytes_transferred >= file_item.size:
            self._last_progress_emit[transfer.id] = now
            self._emit_transfer("transfer_progress", transfer, self.session.token)

    def mark_file_completed(
        self,
        transfer: Transfer,
        file_item: TransferFile,
        *,
        sha256: str | None = None,
        saved_path: str | None = None,
    ) -> None:
        now = time.time()
        file_item.status = FileStatus.COMPLETED
        file_item.bytes_transferred = file_item.size
        file_item.sha256 = sha256
        if saved_path is not None:
            file_item.saved_path = saved_path
        transfer.updated_at = now

        if all(f.status == FileStatus.COMPLETED for f in transfer.files):
            transfer.status = TransferStatus.COMPLETED
            transfer.completed_at = now

        self._emit_transfer("transfer_updated", transfer, self.session.token)

    def mark_file_failed(self, transfer: Transfer, file_item: TransferFile, error: str) -> None:
        now = time.time()
        file_item.status = FileStatus.FAILED
        file_item.error = error
        if transfer.status not in TERMINAL_TRANSFER_STATUSES:
            transfer.status = TransferStatus.FAILED
            transfer.error = error
            transfer.completed_at = now
        transfer.updated_at = now
        self._emit_transfer("transfer_updated", transfer, self.session.token)

    def cancel_transfer(
        self,
        transfer_id: str,
        *,
        token: str | None = None,
        reason: str = "Transfer cancelled.",
    ) -> Transfer:
        """Cancel a pending, approved, or in-progress transfer."""
        session = self.validate_peer_token(token) if token is not None else self._require_active_session()
        transfer = self._get_transfer(session, transfer_id)
        if transfer.status in TERMINAL_TRANSFER_STATUSES:
            return transfer
        now = time.time()
        transfer.status = TransferStatus.CANCELLED
        transfer.error = reason
        transfer.updated_at = now
        transfer.completed_at = now
        for item in transfer.files:
            if item.status in (FileStatus.PENDING, FileStatus.TRANSFERRING):
                item.status = FileStatus.CANCELLED
                item.error = reason
        self._trigger_cancel_hooks(transfer.id)
        self._emit_transfer("transfer_updated", transfer, session.token)
        return transfer

    def register_cancel_hook(self, transfer_id: str, callback: Callable[[], None]) -> Callable[[], None]:
        hooks = self._cancel_hooks.setdefault(transfer_id, [])
        hooks.append(callback)

        def unregister() -> None:
            current = self._cancel_hooks.get(transfer_id)
            if current and callback in current:
                current.remove(callback)

        return unregister

    def _trigger_cancel_hooks(self, transfer_id: str) -> None:
        hooks = self._cancel_hooks.pop(transfer_id, [])
        for hook in hooks:
            try:
                hook()
            except Exception:
                pass

    def _get_transfer(self, session: Session, transfer_id: str) -> Transfer:
        transfer = session.transfers.get(transfer_id)
        if transfer is None:
            raise SessionError("Transfer not found.", status_code=404)
        return transfer

    # ---- SSE Subscriptions ----

    def subscribe_host(self) -> tuple[asyncio.Queue[dict[str, Any]], Callable[[], None]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
        sub = _Subscriber(queue=queue, role="host")
        self._subscribers.add(sub)
        return queue, lambda: self._subscribers.discard(sub)

    def subscribe_peer(self, token: str) -> tuple[asyncio.Queue[dict[str, Any]], Callable[[], None]]:
        self.validate_peer_token(token)
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=128)
        sub = _Subscriber(queue=queue, role="peer", session_token=token)
        self._subscribers.add(sub)
        return queue, lambda: self._subscribers.discard(sub)

    def _emit_host(self, event: str, data: dict[str, Any]) -> None:
        for sub in list(self._subscribers):
            if sub.role == "host":
                self._push(sub.queue, {"event": event, "data": data})

    def _emit_peers(self, session_token: str, event: str, data: dict[str, Any]) -> None:
        for sub in list(self._subscribers):
            if sub.role == "peer" and sub.session_token == session_token:
                self._push(sub.queue, {"event": event, "data": data})

    def _emit_both(
        self,
        event: str,
        *,
        host_data: dict[str, Any],
        peer_data: dict[str, Any],
    ) -> None:
        self._emit_host(event, host_data)
        self._emit_peers(self.session.token, event, peer_data)

    def _emit_transfer(self, event: str, transfer: Transfer, session_token: str) -> None:
        self._emit_host(event, {"transfer": transfer.to_dict(include_paths=True)})
        self._emit_peers(session_token, event, {"transfer": transfer.to_dict(include_paths=False)})

    @staticmethod
    def _push(queue: asyncio.Queue[dict[str, Any]], item: dict[str, Any]) -> None:
        try:
            queue.put_nowait(item)
        except asyncio.QueueFull:
            try:
                queue.get_nowait()
                queue.put_nowait(item)
            except (asyncio.QueueEmpty, asyncio.QueueFull):
                pass
