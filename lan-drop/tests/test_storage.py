"""Tests for safe filename sanitization, collision handling, and atomic streaming writes."""

import hashlib
from pathlib import Path

import pytest

from landrop.storage import (
    AtomicFileWriter,
    StorageError,
    resolve_unique_path,
    sanitize_filename,
)


def test_sanitize_filename_blocks_traversal_and_special_chars() -> None:
    assert sanitize_filename("../../etc/passwd") == "passwd"
    assert sanitize_filename(r"C:\Users\alice\..\..\secret.pdf") == "secret.pdf"
    assert sanitize_filename(".env") == "env"
    assert sanitize_filename("...") == "unnamed_file"
    assert sanitize_filename("") == "unnamed_file"
    assert sanitize_filename("report\x00final.pdf") == "report_final.pdf"
    assert sanitize_filename("photo:2026*01?.jpg") == "photo_2026_01_.jpg"


def test_sanitize_filename_truncates_long_names_preserving_extension() -> None:
    long_name = "a" * 240 + ".pdf"
    result = sanitize_filename(long_name)
    assert len(result) <= 180
    assert result.endswith(".pdf")


def test_resolve_unique_path_deduplicates(tmp_path: Path) -> None:
    p1 = resolve_unique_path(tmp_path, "photo.jpg")
    assert p1.name == "photo.jpg"
    p1.write_bytes(b"first")

    p2 = resolve_unique_path(tmp_path, "photo.jpg")
    assert p2.name == "photo (1).jpg"
    p2.write_bytes(b"second")

    p3 = resolve_unique_path(tmp_path, "photo.jpg")
    assert p3.name == "photo (2).jpg"


def test_atomic_writer_commits_and_verifies_sha256(tmp_path: Path) -> None:
    payload = b"hello local network" * 1024
    expected_sha = hashlib.sha256(payload).hexdigest()

    writer = AtomicFileWriter(tmp_path, "doc.pdf", expected_size=len(payload))
    writer.write(payload[:500])
    writer.write(payload[500:])
    final_path, actual_sha = writer.commit()

    assert final_path == tmp_path / "doc.pdf"
    assert final_path.read_bytes() == payload
    assert actual_sha == expected_sha
    assert not list(tmp_path.glob("*.part"))


def test_atomic_writer_rejects_oversized_stream_and_cleans_part(tmp_path: Path) -> None:
    writer = AtomicFileWriter(tmp_path, "small.txt", expected_size=10)
    writer.write(b"12345")
    with pytest.raises(StorageError, match="exceeded approved file size"):
        writer.write(b"678901")

    assert not list(tmp_path.glob("*.part"))
    assert not (tmp_path / "small.txt").exists()


def test_atomic_writer_rejects_incomplete_stream_and_cleans_part(tmp_path: Path) -> None:
    writer = AtomicFileWriter(tmp_path, "truncated.bin", expected_size=100)
    writer.write(b"only-10-by")
    with pytest.raises(StorageError, match="Incomplete upload"):
        writer.commit()

    assert not list(tmp_path.glob("*.part"))
    assert not (tmp_path / "truncated.bin").exists()
