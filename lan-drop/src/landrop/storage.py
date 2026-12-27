"""Safe local file storage with filename sanitization and atomic streaming writes."""

from __future__ import annotations

import hashlib
import os
import re
import shutil
import tempfile
import uuid
from pathlib import Path


_CONTROL_AND_INVALID_RE = re.compile(r'[\x00-\x1f\x7f<>:"/\\|?*]+')
_WHITESPACE_RE = re.compile(r"\s+")
_MAX_FILENAME_LEN = 180


def sanitize_filename(raw_name: str) -> str:
    """Convert any untrusted filename into a safe single-component filename."""
    if not raw_name:
        return "unnamed_file"

    # Strip any Unix or Windows path segments before sanitizing.
    base = raw_name.replace("\\", "/").split("/")[-1]
    base = _CONTROL_AND_INVALID_RE.sub("_", base)
    base = _WHITESPACE_RE.sub(" ", base).strip()
    # Prevent hidden dotfiles or relative traversals like "." / ".."
    base = base.lstrip(".")
    base = base.strip(" .")

    if not base:
        return "unnamed_file"

    if len(base) > _MAX_FILENAME_LEN:
        stem, dot, ext = base.rpartition(".")
        if dot and stem and len(ext) <= 20:
            max_stem = _MAX_FILENAME_LEN - len(ext) - 1
            base = f"{stem[:max_stem]}.{ext}"
        else:
            base = base[:_MAX_FILENAME_LEN]

    return base


def resolve_unique_path(dest_dir: Path, filename: str) -> Path:
    """Return a non-colliding Path inside dest_dir, guaranteed not to escape dest_dir."""
    dest_dir.mkdir(parents=True, exist_ok=True)
    resolved_dir = dest_dir.resolve()
    safe = sanitize_filename(filename)

    candidate = (resolved_dir / safe).resolve()
    if candidate.parent != resolved_dir:
        raise ValueError(f"Unsafe filename rejected: {filename!r}")

    if not candidate.exists():
        return candidate

    stem = candidate.stem
    suffix = candidate.suffix
    counter = 1
    while True:
        numbered = (resolved_dir / f"{stem} ({counter}){suffix}").resolve()
        if numbered.parent != resolved_dir:
            raise ValueError(f"Unsafe filename rejected: {filename!r}")
        if not numbered.exists():
            return numbered
        counter += 1


class StorageError(Exception):
    """Raised when a streaming write violates size limits or fails."""


class AtomicFileWriter:
    """Stream bytes to a temporary .part file, verify hash & size, and atomically commit."""

    def __init__(
        self,
        dest_dir: Path,
        filename: str,
        *,
        expected_size: int | None = None,
        max_size: int | None = None,
    ) -> None:
        self.dest_dir = dest_dir
        self.dest_dir.mkdir(parents=True, exist_ok=True)
        self.safe_name = sanitize_filename(filename)
        self.expected_size = expected_size
        self.max_size = max_size
        self.part_path = self.dest_dir / f".landrop-{uuid.uuid4().hex}.part"
        self._fp = open(self.part_path, "wb")
        self._hasher = hashlib.sha256()
        self.bytes_written = 0
        self._closed = False
        self._committed = False

    def write(self, chunk: bytes) -> int:
        if self._closed:
            raise StorageError("Cannot write to a closed AtomicFileWriter")
        if not chunk:
            return 0

        new_total = self.bytes_written + len(chunk)
        if self.max_size is not None and new_total > self.max_size:
            self.abort()
            raise StorageError(
                f"File exceeds maximum allowed size ({self.max_size} bytes)"
            )
        if self.expected_size is not None and new_total > self.expected_size:
            self.abort()
            raise StorageError(
                f"Upload exceeded approved file size ({self.expected_size} bytes)"
            )

        self._fp.write(chunk)
        self._hasher.update(chunk)
        self.bytes_written = new_total
        return len(chunk)

    def commit(self) -> tuple[Path, str]:
        """Flush, validate exact expected size, and atomically rename into place."""
        if self._closed:
            raise StorageError("Writer is already closed")
        try:
            self._fp.flush()
            os.fsync(self._fp.fileno())
            self._fp.close()
            self._closed = True

            if self.expected_size is not None and self.bytes_written != self.expected_size:
                self._remove_part()
                raise StorageError(
                    f"Incomplete upload: received {self.bytes_written} of {self.expected_size} bytes"
                )

            final_path = resolve_unique_path(self.dest_dir, self.safe_name)
            os.replace(self.part_path, final_path)
            self._committed = True
            return final_path, self._hasher.hexdigest()
        except Exception:
            self.abort()
            raise

    def abort(self) -> None:
        """Close and delete any partial file."""
        if not self._closed:
            try:
                self._fp.close()
            except OSError:
                pass
            self._closed = True
        if not self._committed:
            self._remove_part()

    def _remove_part(self) -> None:
        try:
            if self.part_path.exists():
                self.part_path.unlink()
        except OSError:
            pass


def create_staging_dir() -> Path:
    """Create an isolated temporary directory for host-to-peer staged files."""
    return Path(tempfile.mkdtemp(prefix="landrop-stage-"))


def remove_path_safely(path: Path) -> None:
    """Remove a temporary file or directory, ignoring missing paths."""
    try:
        if path.is_dir():
            shutil.rmtree(path, ignore_errors=True)
        elif path.exists():
            path.unlink()
    except OSError:
        pass
