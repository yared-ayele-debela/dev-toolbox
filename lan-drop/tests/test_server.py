"""End-to-end async HTTP tests for the LanDrop server."""

import hashlib
from pathlib import Path

import aiohttp
import pytest
from aiohttp.test_utils import TestClient, TestServer

from landrop.config import AppConfig
from landrop.server import APP_MANAGER_KEY, create_app


@pytest.fixture
async def client_env(tmp_path: Path):
    save_dir = tmp_path / "received"
    config = AppConfig(
        advertise_host="192.168.1.50",
        port=8765,
        save_dir=save_dir,
        session_ttl_seconds=300,
        device_name="Workstation",
        open_browser=False,
    )
    app = create_app(config)
    server = TestServer(app)
    client = TestClient(server)
    await client.start_server()
    try:
        yield client, app, save_dir
    finally:
        await client.close()


def _host_headers(app: aiohttp.web.Application) -> dict[str, str]:
    return {"X-Host-Token": app[APP_MANAGER_KEY].host_token}


async def test_host_auth_and_qr_state(client_env) -> None:
    client, app, _save_dir = client_env

    # Unauthenticated host API must fail with 403
    unauth = await client.get("/api/host/state")
    assert unauth.status == 403

    # Authenticated host API returns QR SVG, pairing code, and peer URL
    resp = await client.get("/api/host/state", headers=_host_headers(app))
    assert resp.status == 200
    assert resp.headers.get("Cache-Control") == "no-store"
    assert "default-src 'self'" in resp.headers.get("Content-Security-Policy", "")
    data = await resp.json()
    assert data["host_name"] == "Workstation"
    assert "<svg" in data["qr_svg"]
    assert "landrop-qr-svg" in data["qr_svg"]
    assert "viewBox=" in data["qr_svg"]
    assert data["peer_url"].startswith("http://192.168.1.50:8765/s/")
    assert data["session"]["expired"] is False

    # Opening /host?token=... sets HttpOnly cookie and serves dashboard HTML
    token = app[APP_MANAGER_KEY].host_token
    dash = await client.get(f"/host?token={token}")
    assert dash.status == 200
    html = await dash.text()
    assert "LanDrop — Host Dashboard" in html


async def test_peer_to_host_full_approval_and_upload_flow(client_env) -> None:
    client, app, save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token

    # Peer loads transfer page
    page = await client.get(f"/s/{session_token}")
    assert page.status == 200
    assert "LanDrop — Local File Transfer" in await page.text()

    pdf_bytes = b"%PDF-1.7\n" + (b"0123456789abcdef" * 4096)
    img_bytes = b"\x89PNG\r\n\x1a\n" + (b"\xff\x00\xaa" * 2048)

    # 1. Peer submits transfer request (metadata only)
    req_resp = await client.post(
        f"/api/s/{session_token}/transfers",
        json={
            "sender_name": "iPhone 16",
            "files": [
                {"name": "../../report.pdf", "size": len(pdf_bytes), "mime_type": "application/pdf"},
                {"name": "photo.png", "size": len(img_bytes), "mime_type": "image/png"},
            ],
        },
    )
    assert req_resp.status == 201
    transfer = (await req_resp.json())["transfer"]
    assert transfer["status"] == "pending_approval"
    assert transfer["files"][0]["safe_name"] == "report.pdf"
    tid = transfer["id"]
    f0_id = transfer["files"][0]["id"]
    f1_id = transfer["files"][1]["id"]

    # 2. Attempting to upload before approval MUST return 403 and save nothing
    blocked = await client.put(
        f"/api/s/{session_token}/transfers/{tid}/files/{f0_id}",
        data=pdf_bytes,
    )
    assert blocked.status == 403
    assert list(save_dir.iterdir()) == []

    # 3. Host explicitly approves transfer
    approve = await client.post(
        f"/api/host/transfers/{tid}/approve",
        headers=_host_headers(app),
    )
    assert approve.status == 200
    assert (await approve.json())["transfer"]["status"] == "approved"

    # 4. Peer streams both files
    up0 = await client.put(
        f"/api/s/{session_token}/transfers/{tid}/files/{f0_id}",
        data=pdf_bytes,
    )
    assert up0.status == 200
    up0_data = await up0.json()
    assert up0_data["file"]["status"] == "completed"
    assert up0_data["file"]["sha256"] == hashlib.sha256(pdf_bytes).hexdigest()
    assert up0_data["transfer"]["status"] == "transferring"

    up1 = await client.put(
        f"/api/s/{session_token}/transfers/{tid}/files/{f1_id}",
        data=img_bytes,
    )
    assert up1.status == 200
    up1_data = await up1.json()
    assert up1_data["transfer"]["status"] == "completed"
    assert up1_data["transfer"]["progress_percent"] == 100.0

    # Verify files on disk with zero leftover .part files
    assert (save_dir / "report.pdf").read_bytes() == pdf_bytes
    assert (save_dir / "photo.png").read_bytes() == img_bytes
    assert not list(save_dir.glob("*.part"))


async def test_oversized_upload_past_approved_size_rejected(client_env) -> None:
    client, app, save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token

    req = await client.post(
        f"/api/s/{session_token}/transfers",
        json={"sender_name": "Sneaky", "files": [{"name": "tiny.txt", "size": 5}]},
    )
    transfer = (await req.json())["transfer"]
    tid = transfer["id"]
    fid = transfer["files"][0]["id"]

    await client.post(f"/api/host/transfers/{tid}/approve", headers=_host_headers(app))

    # Send 50 bytes when only 5 were approved
    resp = await client.put(
        f"/api/s/{session_token}/transfers/{tid}/files/{fid}",
        data=b"x" * 50,
    )
    assert resp.status == 400
    assert not (save_dir / "tiny.txt").exists()
    assert not list(save_dir.glob("*.part"))


async def test_host_decline_blocks_peer_upload(client_env) -> None:
    client, app, save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token

    req = await client.post(
        f"/api/s/{session_token}/transfers",
        json={"sender_name": "Unknown", "files": [{"name": "file.bin", "size": 12}]},
    )
    transfer = (await req.json())["transfer"]
    tid = transfer["id"]
    fid = transfer["files"][0]["id"]

    dec = await client.post(f"/api/host/transfers/{tid}/decline", headers=_host_headers(app))
    assert dec.status == 200
    assert (await dec.json())["transfer"]["status"] == "declined"

    up = await client.put(
        f"/api/s/{session_token}/transfers/{tid}/files/{fid}",
        data=b"123456789012",
    )
    assert up.status == 409
    assert list(save_dir.iterdir()) == []


async def test_host_to_peer_offer_approval_and_download(client_env) -> None:
    client, app, _save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token
    content = b"Shared from computer to phone!\n" * 512

    # 1. Host stages a file offer
    form = aiohttp.FormData()
    form.add_field("files", content, filename="slides.pdf", content_type="application/pdf")
    offer_resp = await client.post(
        "/api/host/offers",
        data=form,
        headers=_host_headers(app),
    )
    assert offer_resp.status == 201
    offer = (await offer_resp.json())["transfer"]
    assert offer["status"] == "pending_approval"
    tid = offer["id"]
    fid = offer["files"][0]["id"]

    # 2. Peer cannot download before accepting
    blocked = await client.get(f"/api/s/{session_token}/transfers/{tid}/files/{fid}")
    assert blocked.status == 403

    # 3. Peer approves offer
    acc = await client.post(f"/api/s/{session_token}/transfers/{tid}/accept")
    assert acc.status == 200
    assert (await acc.json())["transfer"]["status"] == "approved"

    # 4. Peer downloads file
    dl = await client.get(f"/api/s/{session_token}/transfers/{tid}/files/{fid}")
    assert dl.status == 200
    assert 'filename="slides.pdf"' in dl.headers.get("Content-Disposition", "")
    assert await dl.read() == content

    # Verify host state shows completed
    state = await (await client.get("/api/host/state", headers=_host_headers(app))).json()
    matched = [t for t in state["session"]["transfers"] if t["id"] == tid][0]
    assert matched["status"] == "completed"


async def test_session_expiry_returns_410_gone(client_env) -> None:
    client, app, _save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token

    # End session from host
    end_resp = await client.post("/api/host/session/end", headers=_host_headers(app))
    assert end_resp.status == 200
    assert (await end_resp.json())["session"]["expired"] is True

    # Peer API and HTML page now return 410 Gone
    api_resp = await client.get(f"/api/s/{session_token}/state")
    assert api_resp.status == 410

    page_resp = await client.get(f"/s/{session_token}")
    assert page_resp.status == 410
    assert "This transfer link has expired" in await page_resp.text()

    # Unknown session returns 404
    unknown_resp = await client.get("/s/nonexistent-token-123")
    assert unknown_resp.status == 404


async def test_host_and_peer_sse_streams_deliver_live_events(client_env) -> None:
    client, app, _save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token

    async with client.get("/api/host/events", headers=_host_headers(app)) as host_sse:
        assert host_sse.status == 200
        assert host_sse.headers["Content-Type"].startswith("text/event-stream")
        first_event = await host_sse.content.readline()
        assert first_event.decode().strip() == "event: state"
        first_data = await host_sse.content.readline()
        assert b'"host_name":"Workstation"' in first_data
        await host_sse.content.readline()  # blank separator

        # Connect a peer SSE stream and verify host receives peers_updated + peer receives state
        async with client.get(f"/api/s/{session_token}/events?name=Phone") as peer_sse:
            assert peer_sse.status == 200
            peer_ev = await peer_sse.content.readline()
            assert peer_ev.decode().strip() == "event: state"
            peer_data = await peer_sse.content.readline()
            assert b'"host_name":"Workstation"' in peer_data

            host_ev = await host_sse.content.readline()
            assert host_ev.decode().strip() == "event: peers_updated"
            host_data = await host_sse.content.readline()
            assert b'"name":"Phone"' in host_data


async def test_peer_post_upload_and_client_fail_endpoint(client_env) -> None:
    client, app, save_dir = client_env
    session_token = app[APP_MANAGER_KEY].session.token
    body = b"mobile-post-upload-payload" * 128

    # Test POST upload (used by mobile peer.js)
    req = await client.post(
        f"/api/s/{session_token}/transfers",
        json={"sender_name": "Android", "files": [{"name": "clip.mp4", "size": len(body)}]},
    )
    transfer = (await req.json())["transfer"]
    tid = transfer["id"]
    fid = transfer["files"][0]["id"]

    await client.post(f"/api/host/transfers/{tid}/approve", headers=_host_headers(app))
    up = await client.post(
        f"/api/s/{session_token}/transfers/{tid}/files/{fid}",
        data=body,
        headers={"Content-Type": "application/octet-stream"},
    )
    assert up.status == 200
    assert (save_dir / "clip.mp4").read_bytes() == body

    # Test peer failure reporting transitions approved -> failed instead of staying stuck
    req2 = await client.post(
        f"/api/s/{session_token}/transfers",
        json={"sender_name": "Android", "files": [{"name": "broken.jpg", "size": 100}]},
    )
    t2 = (await req2.json())["transfer"]
    await client.post(f"/api/host/transfers/{t2['id']}/approve", headers=_host_headers(app))
    fail_resp = await client.post(
        f"/api/s/{session_token}/transfers/{t2['id']}/fail",
        json={"error": "Could not read selected file"},
    )
    assert fail_resp.status == 200
    failed = (await fail_resp.json())["transfer"]
    assert failed["status"] == "failed"
    assert failed["error"] == "Could not read selected file"
