"""Data models for LanDrop sessions and transfers."""

from __future__ import annotations

import time
from dataclasses import dataclass, field
from enum import Enum
from typing import Any


class TransferDirection(str, Enum):
    PEER_TO_HOST = "peer_to_host"
    HOST_TO_PEER = "host_to_peer"


class TransferStatus(str, Enum):
    PENDING_APPROVAL = "pending_approval"
    APPROVED = "approved"
    TRANSFERRING = "transferring"
    COMPLETED = "completed"
    DECLINED = "declined"
    CANCELLED = "cancelled"
    EXPIRED = "expired"
    FAILED = "failed"


class FileStatus(str, Enum):
    PENDING = "pending"
    TRANSFERRING = "transferring"
    COMPLETED = "completed"
    CANCELLED = "cancelled"
    FAILED = "failed"


TERMINAL_TRANSFER_STATUSES = frozenset(
    {
        TransferStatus.COMPLETED,
        TransferStatus.DECLINED,
        TransferStatus.CANCELLED,
        TransferStatus.EXPIRED,
        TransferStatus.FAILED,
    }
)


@dataclass
class TransferFile:
    """Single file within a transfer batch."""

    id: str
    original_name: str
    safe_name: str
    size: int
    mime_type: str = "application/octet-stream"
    status: FileStatus = FileStatus.PENDING
    bytes_transferred: int = 0
    sha256: str | None = None
    saved_path: str | None = None
    source_path: str | None = None
    is_staged_temp: bool = False
    error: str | None = None

    @property
    def progress_percent(self) -> float:
        if self.size <= 0:
            return 100.0 if self.status == FileStatus.COMPLETED else 0.0
        return min(100.0, round((self.bytes_transferred / self.size) * 100.0, 2))

    def to_dict(self, include_paths: bool = False) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "id": self.id,
            "original_name": self.original_name,
            "safe_name": self.safe_name,
            "size": self.size,
            "mime_type": self.mime_type,
            "status": self.status.value,
            "bytes_transferred": self.bytes_transferred,
            "progress_percent": self.progress_percent,
            "sha256": self.sha256,
            "error": self.error,
        }
        if include_paths:
            payload["saved_path"] = self.saved_path
        return payload


@dataclass
class Transfer:
    """A transfer batch containing one or more files requiring explicit receiver approval."""

    id: str
    session_id: str
    direction: TransferDirection
    sender_name: str
    sender_ip: str
    status: TransferStatus
    files: list[TransferFile] = field(default_factory=list)
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    started_at: float | None = None
    completed_at: float | None = None
    error: str | None = None

    @property
    def total_bytes(self) -> int:
        return sum(f.size for f in self.files)

    @property
    def transferred_bytes(self) -> int:
        return sum(f.bytes_transferred for f in self.files)

    @property
    def progress_percent(self) -> float:
        total = self.total_bytes
        if total <= 0:
            return 100.0 if self.status == TransferStatus.COMPLETED else 0.0
        return min(100.0, round((self.transferred_bytes / total) * 100.0, 2))

    @property
    def speed_bps(self) -> float:
        if self.started_at is None:
            return 0.0
        end = self.completed_at if self.completed_at is not None else time.time()
        elapsed = max(end - self.started_at, 0.05)
        return round(self.transferred_bytes / elapsed, 1)

    def get_file(self, file_id: str) -> TransferFile | None:
        for item in self.files:
            if item.id == file_id:
                return item
        return None

    def to_dict(self, include_paths: bool = False) -> dict[str, Any]:
        return {
            "id": self.id,
            "session_id": self.session_id,
            "direction": self.direction.value,
            "sender_name": self.sender_name,
            "sender_ip": self.sender_ip,
            "status": self.status.value,
            "files": [f.to_dict(include_paths=include_paths) for f in self.files],
            "file_count": len(self.files),
            "total_bytes": self.total_bytes,
            "transferred_bytes": self.transferred_bytes,
            "progress_percent": self.progress_percent,
            "speed_bps": self.speed_bps,
            "created_at": self.created_at,
            "updated_at": self.updated_at,
            "started_at": self.started_at,
            "completed_at": self.completed_at,
            "error": self.error,
        }


@dataclass
class Session:
    """An auto-expiring local-network transfer session."""

    id: str
    token: str
    pairing_code: str
    created_at: float
    expires_at: float
    ended: bool = False
    transfers: dict[str, Transfer] = field(default_factory=dict)
    connected_peers: dict[str, dict[str, Any]] = field(default_factory=dict)

    def is_expired(self, now: float | None = None) -> bool:
        current = time.time() if now is None else now
        return self.ended or current >= self.expires_at

    def remaining_seconds(self, now: float | None = None) -> int:
        if self.ended:
            return 0
        current = time.time() if now is None else now
        return max(0, int(self.expires_at - current))

    def to_dict(
        self,
        *,
        include_token: bool = True,
        include_paths: bool = False,
        now: float | None = None,
    ) -> dict[str, Any]:
        current = time.time() if now is None else now
        ordered_transfers = sorted(
            self.transfers.values(),
            key=lambda t: t.created_at,
            reverse=True,
        )
        data: dict[str, Any] = {
            "id": self.id,
            "pairing_code": self.pairing_code,
            "created_at": self.created_at,
            "expires_at": self.expires_at,
            "remaining_seconds": self.remaining_seconds(current),
            "expired": self.is_expired(current),
            "connected_peers": list(self.connected_peers.values()),
            "transfers": [t.to_dict(include_paths=include_paths) for t in ordered_transfers],
        }
        if include_token:
            data["token"] = self.token
        return data
