"""SQLite storage manager with indexing, FTS5 support, retention auto-purge, and strict permissions."""

import json
import logging
import os
import sqlite3
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from clipmgr.constants import (
    DB_FILE,
    DEFAULT_RETENTION_DAYS,
    ensure_secure_directories,
    secure_file,
)
from clipmgr.models import ClipEntry, ContentType
from clipmgr.storage.encryption import ContentCipher

logger = logging.getLogger(__name__)


class DatabaseManager:
    """Manages SQLite storage for clipboard entries with encryption and indexing."""

    def __init__(
        self,
        db_path: Optional[Path] = None,
        encryption_enabled: bool = False,
        retention_days: int = DEFAULT_RETENTION_DAYS,
    ) -> None:
        self.db_path = db_path or DB_FILE
        self.retention_days = retention_days
        self.cipher = ContentCipher(enabled=encryption_enabled)

        # Enforce secure directory and file permissions
        ensure_secure_directories()
        self._init_database()

    def _get_connection(self) -> sqlite3.Connection:
        """Create a configured SQLite connection."""
        conn = sqlite3.connect(
            str(self.db_path),
            timeout=10.0,
            check_same_thread=False,
            isolation_level=None,  # Autocommit mode
        )
        conn.row_factory = sqlite3.Row
        # Enable Write-Ahead Logging for high concurrency and performance
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA synchronous=NORMAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        return conn

    def _init_database(self) -> None:
        """Create schema tables, indexes, and triggers."""
        # Ensure file permissions on the database
        if not self.db_path.exists():
            self.db_path.touch(mode=0o600, exist_ok=True)
        secure_file(self.db_path)

        with self._get_connection() as conn:
            # Main clipboard entries table
            conn.execute("""
                CREATE TABLE IF NOT EXISTS clipboard_entries (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    content TEXT NOT NULL,
                    content_type TEXT NOT NULL,
                    source_app TEXT,
                    timestamp REAL NOT NULL,
                    pinned INTEGER DEFAULT 0,
                    size_bytes INTEGER NOT NULL,
                    is_sensitive INTEGER DEFAULT 0,
                    content_hash TEXT NOT NULL,
                    preview TEXT,
                    extra_data TEXT
                );
            """)

            # Standard B-tree indexes for fast queries and deduplication
            conn.execute("CREATE INDEX IF NOT EXISTS idx_entries_timestamp ON clipboard_entries(timestamp DESC);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_entries_pinned ON clipboard_entries(pinned DESC);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_entries_type ON clipboard_entries(content_type);")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_entries_hash ON clipboard_entries(content_hash);")

            # FTS5 Virtual Table for full-text search (only used for non-encrypted entries)
            try:
                conn.execute("""
                    CREATE VIRTUAL TABLE IF NOT EXISTS clipboard_fts USING fts5(
                        content,
                        content_rowid UNINDEXED,
                        tokenize='unicode61'
                    );
                """)
            except sqlite3.OperationalError as e:
                logger.warning("SQLite FTS5 virtual table initialization warning: %s", e)

        # Enforce file permissions on WAL and SHM files if they exist
        wal = Path(f"{self.db_path}-wal")
        shm = Path(f"{self.db_path}-shm")
        secure_file(wal)
        secure_file(shm)

    def _row_to_entry(self, row: sqlite3.Row) -> ClipEntry:
        """Convert an SQLite Row to a ClipEntry, decrypting content if needed."""
        raw_content = row["content"]
        raw_preview = row["preview"] or ""

        content = self.cipher.decrypt(raw_content)
        preview = self.cipher.decrypt(raw_preview)

        extra_data = None
        if row["extra_data"]:
            try:
                extra_data = json.loads(row["extra_data"])
            except Exception:
                pass

        return ClipEntry(
            id=row["id"],
            content=content,
            content_type=ContentType.from_str(row["content_type"]),
            source_app=row["source_app"],
            timestamp=float(row["timestamp"]),
            pinned=bool(row["pinned"]),
            size_bytes=int(row["size_bytes"]),
            is_sensitive=bool(row["is_sensitive"]),
            content_hash=row["content_hash"],
            preview=preview,
            extra_data=extra_data,
        )

    def get_most_recent(self) -> Optional[ClipEntry]:
        """Fetch the most recently recorded clipboard entry."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT * FROM clipboard_entries ORDER BY timestamp DESC LIMIT 1;"
            )
            row = cursor.fetchone()
            if row:
                return self._row_to_entry(row)
        return None

    def add_entry(
        self, entry: ClipEntry, deduplicate_strategy: str = "bump"
    ) -> Tuple[Optional[ClipEntry], bool]:
        """Add a new clipboard entry with deduplication.

        Args:
            entry: ClipEntry to save.
            deduplicate_strategy: 'bump' (move existing to top), 'ignore' (skip), or 'allow'.

        Returns:
            Tuple of (saved_or_existing_entry, was_new_insert).
        """
        # Deduplication check against the most recent entry
        most_recent = self.get_most_recent()
        if most_recent and most_recent.content_hash == entry.content_hash:
            if deduplicate_strategy == "bump":
                # Update timestamp and optional source_app of existing entry
                now = time.time()
                with self._get_connection() as conn:
                    conn.execute(
                        "UPDATE clipboard_entries SET timestamp = ?, source_app = coalesce(?, source_app) WHERE id = ?;",
                        (now, entry.source_app, most_recent.id),
                    )
                most_recent.timestamp = now
                if entry.source_app:
                    most_recent.source_app = entry.source_app
                logger.debug("Deduplicated entry (bumped timestamp for ID %s)", most_recent.id)
                return most_recent, False

            elif deduplicate_strategy == "ignore":
                logger.debug("Deduplicated entry (ignored identical clip)")
                return most_recent, False

        # Encrypt content and preview if encryption is active
        stored_content = self.cipher.encrypt(entry.content)
        stored_preview = self.cipher.encrypt(entry.preview)
        extra_json = json.dumps(entry.extra_data) if entry.extra_data else None

        with self._get_connection() as conn:
            cursor = conn.execute(
                """
                INSERT INTO clipboard_entries (
                    content, content_type, source_app, timestamp, pinned,
                    size_bytes, is_sensitive, content_hash, preview, extra_data
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?);
                """,
                (
                    stored_content,
                    entry.content_type.value,
                    entry.source_app,
                    entry.timestamp,
                    1 if entry.pinned else 0,
                    entry.size_bytes,
                    1 if entry.is_sensitive else 0,
                    entry.content_hash,
                    stored_preview,
                    extra_json,
                ),
            )
            entry_id = cursor.lastrowid
            entry.id = entry_id

            # If not encrypted and not sensitive, index into FTS
            if not self.cipher.enabled and not entry.is_sensitive:
                try:
                    conn.execute(
                        "INSERT INTO clipboard_fts (content, content_rowid) VALUES (?, ?);",
                        (entry.content, entry_id),
                    )
                except Exception as e:
                    logger.debug("FTS index insert failed: %s", e)

        return entry, True

    def get_entry(self, entry_id: int) -> Optional[ClipEntry]:
        """Fetch a single entry by its ID."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT * FROM clipboard_entries WHERE id = ?;", (entry_id,)
            )
            row = cursor.fetchone()
            if row:
                return self._row_to_entry(row)
        return None

    def get_recent_entries(
        self,
        limit: int = 50,
        content_type: Optional[ContentType] = None,
        pinned_only: bool = False,
        include_sensitive: bool = True,
    ) -> List[ClipEntry]:
        """Retrieve recent entries, with pinned entries prioritized first."""
        query = "SELECT * FROM clipboard_entries WHERE 1=1"
        params: List[Any] = []

        if pinned_only:
            query += " AND pinned = 1"

        if content_type:
            query += " AND content_type = ?"
            params.append(content_type.value)

        if not include_sensitive:
            query += " AND is_sensitive = 0"

        # Pinned entries come first, then ordered by most recent timestamp
        query += " ORDER BY pinned DESC, timestamp DESC LIMIT ?;"
        params.append(limit)

        entries = []
        with self._get_connection() as conn:
            cursor = conn.execute(query, tuple(params))
            for row in cursor.fetchall():
                entries.append(self._row_to_entry(row))
        return entries

    def search_entries(
        self,
        query_str: str,
        limit: int = 50,
        content_type: Optional[ContentType] = None,
        include_sensitive: bool = False,
    ) -> List[ClipEntry]:
        """Search entries using substring matching or FTS5 index."""
        clean_q = query_str.strip()
        if not clean_q:
            return self.get_recent_entries(
                limit=limit,
                content_type=content_type,
                include_sensitive=include_sensitive,
            )

        entries = []
        with self._get_connection() as conn:
            # Substring search over database content
            sql = "SELECT * FROM clipboard_entries WHERE content LIKE ?"
            params: List[Any] = [f"%{clean_q}%"]

            if content_type:
                sql += " AND content_type = ?"
                params.append(content_type.value)

            if not include_sensitive:
                sql += " AND is_sensitive = 0"

            sql += " ORDER BY pinned DESC, timestamp DESC LIMIT ?;"
            params.append(limit)

            cursor = conn.execute(sql, tuple(params))
            for row in cursor.fetchall():
                entries.append(self._row_to_entry(row))

        return entries

    def toggle_pinned(self, entry_id: int) -> bool:
        """Toggle pinned status for an entry. Returns new pinned state."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "SELECT pinned FROM clipboard_entries WHERE id = ?;", (entry_id,)
            )
            row = cursor.fetchone()
            if not row:
                return False

            new_state = 0 if row["pinned"] else 1
            conn.execute(
                "UPDATE clipboard_entries SET pinned = ? WHERE id = ?;",
                (new_state, entry_id),
            )
            return bool(new_state)

    def set_pinned(self, entry_id: int, pinned: bool) -> bool:
        """Explicitly set pinned state for an entry."""
        with self._get_connection() as conn:
            cursor = conn.execute(
                "UPDATE clipboard_entries SET pinned = ? WHERE id = ?;",
                (1 if pinned else 0, entry_id),
            )
            return cursor.rowcount > 0

    def delete_entry(self, entry_id: int) -> bool:
        """Permanently delete an entry from history and FTS index."""
        with self._get_connection() as conn:
            try:
                conn.execute(
                    "DELETE FROM clipboard_fts WHERE content_rowid = ?;", (entry_id,)
                )
            except Exception:
                pass

            cursor = conn.execute(
                "DELETE FROM clipboard_entries WHERE id = ?;", (entry_id,)
            )
            return cursor.rowcount > 0

    def clear_history(self, keep_pinned: bool = True) -> int:
        """Clear history entries. By default, pinned items are preserved."""
        with self._get_connection() as conn:
            if keep_pinned:
                cursor = conn.execute("DELETE FROM clipboard_entries WHERE pinned = 0;")
                try:
                    conn.execute("DELETE FROM clipboard_fts WHERE content_rowid NOT IN (SELECT id FROM clipboard_entries);")
                except Exception:
                    pass
            else:
                cursor = conn.execute("DELETE FROM clipboard_entries;")
                try:
                    conn.execute("DELETE FROM clipboard_fts;")
                except Exception:
                    pass
            deleted = cursor.rowcount

        return deleted

    def purge_expired(self, retention_days: Optional[int] = None) -> int:
        """Purge unpinned entries older than the retention window (default 30 days)."""
        days = retention_days if retention_days is not None else self.retention_days
        if days <= 0:
            return 0  # Retention disabled

        cutoff = time.time() - (days * 86400)
        with self._get_connection() as conn:
            cursor = conn.execute(
                "DELETE FROM clipboard_entries WHERE pinned = 0 AND timestamp < ?;",
                (cutoff,),
            )
            deleted = cursor.rowcount
            if deleted > 0:
                try:
                    conn.execute("DELETE FROM clipboard_fts WHERE content_rowid NOT IN (SELECT id FROM clipboard_entries);")
                except Exception:
                    pass
                logger.info("Purged %d expired clipboard entries older than %d days", deleted, days)
        return deleted

    def get_stats(self) -> Dict[str, Any]:
        """Return aggregate statistics about the clipboard history."""
        with self._get_connection() as conn:
            total_cursor = conn.execute("SELECT COUNT(*) as count FROM clipboard_entries;")
            total_count = total_cursor.fetchone()["count"]

            pinned_cursor = conn.execute("SELECT COUNT(*) as count FROM clipboard_entries WHERE pinned = 1;")
            pinned_count = pinned_cursor.fetchone()["count"]

            sensitive_cursor = conn.execute("SELECT COUNT(*) as count FROM clipboard_entries WHERE is_sensitive = 1;")
            sensitive_count = sensitive_cursor.fetchone()["count"]

            type_cursor = conn.execute(
                "SELECT content_type, COUNT(*) as count FROM clipboard_entries GROUP BY content_type;"
            )
            type_counts = {row["content_type"]: row["count"] for row in type_cursor.fetchall()}

        db_size = self.db_path.stat().st_size if self.db_path.exists() else 0

        return {
            "total_entries": total_count,
            "pinned_entries": pinned_count,
            "sensitive_entries": sensitive_count,
            "type_counts": type_counts,
            "database_size_bytes": db_size,
            "database_path": str(self.db_path),
            "encryption_active": self.cipher.enabled,
        }

    def export_all(
        self, include_sensitive: bool = False, pinned_only: bool = False
    ) -> List[Dict[str, Any]]:
        """Export history entries to serializable dictionaries for backup."""
        entries = self.get_recent_entries(
            limit=100000,
            pinned_only=pinned_only,
            include_sensitive=include_sensitive,
        )
        return [entry.to_dict() for entry in entries]

    def import_entries(
        self, entries_data: List[Dict[str, Any]], merge: bool = True
    ) -> int:
        """Import history entries from parsed JSON list.

        Args:
            entries_data: List of entry dicts.
            merge: If False, existing unpinned history is cleared first.

        Returns:
            Number of imported entries.
        """
        if not merge:
            self.clear_history(keep_pinned=False)

        count = 0
        for data in entries_data:
            try:
                entry = ClipEntry.from_dict(data)
                # Avoid duplicates
                self.add_entry(entry, deduplicate_strategy="ignore")
                count += 1
            except Exception as e:
                logger.warning("Skipping invalid entry during import: %s", e)

        return count
