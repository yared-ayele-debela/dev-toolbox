"""Tests for session lifecycle, auto-expiration, and transfer approval state machine."""

import re
from pathlib import Path

import pytest

from landrop.config import AppConfig
from landrop.models import TransferStatus
from landrop.session_manager import (
    ApprovalRequiredError,
    SessionError,
    SessionExpiredError,
    SessionManager,
    SessionNotFoundError,
)


def _make_manager(tmp_path: Path, ttl: int = 120) -> SessionManager:
    cfg = AppConfig(save_dir=tmp_path / "recv", session_ttl_seconds=ttl)
    return SessionManager(cfg)


def test_session_creation_pairing_code_and_rotation(tmp_path: Path) -> None:
    mgr = _make_manager(tmp_path)
    first = mgr.session
    assert re.fullmatch(r"\d{3}-\d{3}", first.pairing_code)
    assert mgr.validate_peer_token(first.token).id == first.id

    second = mgr.create_session()
    assert second.token != first.token
    assert mgr.validate_peer_token(second.token).id == second.id

    with pytest.raises(SessionExpiredError):
        mgr.validate_peer_token(first.token)

    with pytest.raises(SessionNotFoundError):
        mgr.validate_peer_token("completely-unknown-token")


def test_automatic_session_expiration_cancels_transfers_and_runs_hooks(tmp_path: Path) -> None:
    mgr = _make_manager(tmp_path, ttl=60)
    token = mgr.session.token
    transfer = mgr.request_peer_transfer(
        token,
        sender_name="Phone",
        sender_ip="192.168.1.25",
        files_meta=[{"name": "photo.jpg", "size": 1024}],
    )
    hook_called = False

    def on_cancel() -> None:
        nonlocal hook_called
        hook_called = True

    mgr.register_cancel_hook(transfer.id, on_cancel)

    # Advance virtual clock past expiration
    expired_now = mgr.check_expiration(now=mgr.session.expires_at + 1.0)
    assert expired_now is True
    assert hook_called is True
    assert transfer.status == TransferStatus.EXPIRED

    with pytest.raises(SessionExpiredError):
        mgr.validate_peer_token(token)


def test_peer_upload_requires_explicit_host_approval(tmp_path: Path) -> None:
    mgr = _make_manager(tmp_path)
    token = mgr.session.token
    transfer = mgr.request_peer_transfer(
        token,
        sender_name="Pixel",
        sender_ip="192.168.1.30",
        files_meta=[{"name": "notes.pdf", "size": 500}],
    )
    file_id = transfer.files[0].id

    # Must fail before approval
    with pytest.raises(ApprovalRequiredError):
        mgr.ensure_upload_allowed(token, transfer.id, file_id)

    # Approve and verify allowed
    approved = mgr.approve_transfer(transfer.id)
    assert approved.status == TransferStatus.APPROVED

    t_out, f_out = mgr.ensure_upload_allowed(token, transfer.id, file_id)
    assert t_out.status == TransferStatus.TRANSFERRING
    assert f_out.id == file_id


def test_declined_transfer_cannot_upload(tmp_path: Path) -> None:
    mgr = _make_manager(tmp_path)
    token = mgr.session.token
    transfer = mgr.request_peer_transfer(
        token,
        sender_name="Laptop",
        sender_ip="192.168.1.40",
        files_meta=[{"name": "archive.zip", "size": 2048}],
    )
    mgr.decline_transfer(transfer.id)
    assert transfer.status == TransferStatus.DECLINED

    with pytest.raises(SessionError) as exc_info:
        mgr.ensure_upload_allowed(token, transfer.id, transfer.files[0].id)
    assert exc_info.value.status_code == 409


def test_host_offer_requires_peer_approval_before_download(tmp_path: Path) -> None:
    sample = tmp_path / "manual.pdf"
    sample.write_bytes(b"%PDF-1.7 sample")

    mgr = _make_manager(tmp_path)
    token = mgr.session.token
    offer = mgr.create_host_offer([{"source_path": str(sample), "name": "manual.pdf"}])
    file_id = offer.files[0].id

    with pytest.raises(ApprovalRequiredError):
        mgr.ensure_download_allowed(token, offer.id, file_id)

    mgr.accept_host_offer(token, offer.id)
    t_out, f_out = mgr.ensure_download_allowed(token, offer.id, file_id)
    assert t_out.status == TransferStatus.TRANSFERRING
    assert f_out.safe_name == "manual.pdf"
