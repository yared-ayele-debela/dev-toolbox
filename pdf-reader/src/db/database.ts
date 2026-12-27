import { AnnotationItem, BookmarkItem, HighlightItem, JumpPosition, RecentFile } from '../types';

// Check if running inside Tauri environment
export const isTauri = (): boolean => {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
};

// Database interface for both Tauri SQLite plugin and fallback
interface IDatabaseService {
  init(): Promise<void>;
  addRecentFile(file: Omit<RecentFile, 'id'>): Promise<void>;
  getRecentFiles(limit?: number): Promise<RecentFile[]>;
  updateRecentFilePage(path: string, page: number): Promise<void>;
  removeRecentFile(path: string): Promise<void>;
  getSetting<T>(key: string, defaultValue: T): Promise<T>;
  setSetting(key: string, value: unknown): Promise<void>;

  // Bookmarks
  getBookmarks(docKey: string): Promise<BookmarkItem[]>;
  saveBookmark(bookmark: BookmarkItem): Promise<void>;
  deleteBookmark(id: string): Promise<void>;

  // Highlights
  getHighlights(docKey: string): Promise<HighlightItem[]>;
  saveHighlight(highlight: HighlightItem): Promise<void>;
  deleteHighlight(id: string): Promise<void>;

  // Annotations
  getAnnotations(docKey: string): Promise<AnnotationItem[]>;
  saveAnnotation(annotation: AnnotationItem): Promise<void>;
  deleteAnnotation(id: string): Promise<void>;

  // Recent Jump Positions
  getRecentJumps(docKey: string, limit?: number): Promise<JumpPosition[]>;
  saveJumpPosition(jump: JumpPosition): Promise<void>;
  clearRecentJumps(docKey: string): Promise<void>;
}

const FALLBACK_BOOKMARKS_KEY = 'aeropdf_bookmarks';
const FALLBACK_HIGHLIGHTS_KEY = 'aeropdf_highlights';
const FALLBACK_ANNOTATIONS_KEY = 'aeropdf_annotations';
const FALLBACK_JUMPS_KEY = 'aeropdf_recent_jumps';

class SQLiteDatabaseService implements IDatabaseService {
  private db: any = null;
  private initialized = false;

  async init(): Promise<void> {
    if (this.initialized) return;

    if (isTauri()) {
      try {
        const Database = (await import('@tauri-apps/plugin-sql')).default;
        this.db = await Database.load('sqlite:pdfreader.db');

        // Create tables if they do not exist
        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS recent_files (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            path TEXT UNIQUE NOT NULL,
            title TEXT NOT NULL,
            last_opened INTEGER NOT NULL,
            last_page INTEGER NOT NULL DEFAULT 1,
            total_pages INTEGER NOT NULL DEFAULT 1
          );
        `);

        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS user_settings (
            key TEXT PRIMARY KEY NOT NULL,
            value TEXT NOT NULL
          );
        `);

        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS bookmarks (
            id TEXT PRIMARY KEY NOT NULL,
            doc_key TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            heading_id TEXT,
            title TEXT NOT NULL,
            note TEXT,
            created_at INTEGER NOT NULL
          );
        `);
        await this.db.execute(`
          CREATE INDEX IF NOT EXISTS idx_bookmarks_doc_key ON bookmarks(doc_key);
        `);

        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS highlights (
            id TEXT PRIMARY KEY NOT NULL,
            doc_key TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            text TEXT NOT NULL,
            color TEXT NOT NULL,
            rects_json TEXT NOT NULL,
            note TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
        `);
        await this.db.execute(`
          CREATE INDEX IF NOT EXISTS idx_highlights_doc_key ON highlights(doc_key);
        `);

        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS annotations (
            id TEXT PRIMARY KEY NOT NULL,
            doc_key TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            x REAL NOT NULL,
            y REAL NOT NULL,
            content TEXT NOT NULL,
            color TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
          );
        `);
        await this.db.execute(`
          CREATE INDEX IF NOT EXISTS idx_annotations_doc_key ON annotations(doc_key);
        `);

        await this.db.execute(`
          CREATE TABLE IF NOT EXISTS recent_jumps (
            id TEXT PRIMARY KEY NOT NULL,
            doc_key TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            label TEXT NOT NULL,
            source TEXT NOT NULL,
            timestamp INTEGER NOT NULL
          );
        `);
        await this.db.execute(`
          CREATE INDEX IF NOT EXISTS idx_recent_jumps_doc_key ON recent_jumps(doc_key, timestamp DESC);
        `);

        this.initialized = true;
        return;
      } catch (err) {
        console.warn('Tauri SQL plugin failed to load, falling back to memory/local storage:', err);
      }
    }

    // Fallback if not Tauri or Tauri SQL failed
    this.initialized = true;
  }

  async addRecentFile(file: Omit<RecentFile, 'id'>): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO recent_files (path, title, last_opened, last_page, total_pages)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT(path) DO UPDATE SET
             last_opened = excluded.last_opened,
             last_page = excluded.last_page,
             total_pages = excluded.total_pages;`,
          [file.path, file.title, file.lastOpened, file.lastPage, file.totalPages]
        );
        return;
      } catch (err) {
        console.error('Failed to add recent file in SQLite:', err);
      }
    }

    // Fallback store
    const recents = this.getFallbackRecentFiles();
    const filtered = recents.filter((f) => f.path !== file.path);
    filtered.unshift({ ...file, id: Date.now() });
    localStorage.setItem('aeropdf_recent_files', JSON.stringify(filtered.slice(0, 20)));
  }

  async getRecentFiles(limit = 10): Promise<RecentFile[]> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT id, path, title, last_opened as lastOpened, last_page as lastPage, total_pages as totalPages
           FROM recent_files
           ORDER BY last_opened DESC
           LIMIT $1;`,
          [limit]
        );
        return rows;
      } catch (err) {
        console.error('Failed to get recent files from SQLite:', err);
      }
    }

    return this.getFallbackRecentFiles().slice(0, limit);
  }

  async updateRecentFilePage(path: string, page: number): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(
          `UPDATE recent_files SET last_page = $1, last_opened = $2 WHERE path = $3;`,
          [page, Date.now(), path]
        );
        return;
      } catch (err) {
        console.error('Failed to update recent file page in SQLite:', err);
      }
    }

    const recents = this.getFallbackRecentFiles();
    const match = recents.find((f) => f.path === path);
    if (match) {
      match.lastPage = page;
      match.lastOpened = Date.now();
      localStorage.setItem('aeropdf_recent_files', JSON.stringify(recents));
    }
  }

  async removeRecentFile(path: string): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(`DELETE FROM recent_files WHERE path = $1;`, [path]);
        return;
      } catch (err) {
        console.error('Failed to remove recent file from SQLite:', err);
      }
    }

    const recents = this.getFallbackRecentFiles().filter((f) => f.path !== path);
    localStorage.setItem('aeropdf_recent_files', JSON.stringify(recents));
  }

  async getSetting<T>(key: string, defaultValue: T): Promise<T> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT value FROM user_settings WHERE key = $1;`,
          [key]
        );
        if (rows.length > 0) {
          return JSON.parse(rows[0].value) as T;
        }
      } catch (err) {
        console.error(`Failed to get setting ${key} from SQLite:`, err);
      }
    }

    const raw = localStorage.getItem(`aeropdf_setting_${key}`);
    if (raw) {
      try {
        return JSON.parse(raw) as T;
      } catch {
        return defaultValue;
      }
    }
    return defaultValue;
  }

  async setSetting(key: string, value: unknown): Promise<void> {
    await this.init();
    const strVal = JSON.stringify(value);
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO user_settings (key, value) VALUES ($1, $2)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value;`,
          [key, strVal]
        );
        return;
      } catch (err) {
        console.error(`Failed to set setting ${key} in SQLite:`, err);
      }
    }

    localStorage.setItem(`aeropdf_setting_${key}`, strVal);
  }

  async getBookmarks(docKey: string): Promise<BookmarkItem[]> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT id, doc_key as docKey, page_number as pageNumber, heading_id as headingId,
                  title, note, created_at as createdAt
           FROM bookmarks
           WHERE doc_key = $1
           ORDER BY page_number ASC, created_at ASC;`,
          [docKey]
        );
        return rows.map((r) => ({
          id: r.id,
          docKey: r.docKey,
          pageNumber: Number(r.pageNumber),
          headingId: r.headingId || undefined,
          title: r.title,
          note: r.note || undefined,
          createdAt: Number(r.createdAt),
        }));
      } catch (err) {
        console.error('Failed to get bookmarks from SQLite:', err);
      }
    }

    return this.getFallbackCollection<BookmarkItem>(FALLBACK_BOOKMARKS_KEY)
      .filter((b) => b.docKey === docKey)
      .sort((a, b) => (a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber));
  }

  async saveBookmark(bookmark: BookmarkItem): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO bookmarks (id, doc_key, page_number, heading_id, title, note, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT(id) DO UPDATE SET
             page_number = excluded.page_number,
             heading_id = excluded.heading_id,
             title = excluded.title,
             note = excluded.note;`,
          [
            bookmark.id,
            bookmark.docKey,
            bookmark.pageNumber,
            bookmark.headingId ?? null,
            bookmark.title,
            bookmark.note ?? null,
            bookmark.createdAt,
          ]
        );
        return;
      } catch (err) {
        console.error('Failed to save bookmark in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<BookmarkItem>(FALLBACK_BOOKMARKS_KEY).filter(
      (b) => b.id !== bookmark.id
    );
    items.push(bookmark);
    this.setFallbackCollection(FALLBACK_BOOKMARKS_KEY, items);
  }

  async deleteBookmark(id: string): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(`DELETE FROM bookmarks WHERE id = $1;`, [id]);
        return;
      } catch (err) {
        console.error('Failed to delete bookmark in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<BookmarkItem>(FALLBACK_BOOKMARKS_KEY).filter(
      (b) => b.id !== id
    );
    this.setFallbackCollection(FALLBACK_BOOKMARKS_KEY, items);
  }

  async getHighlights(docKey: string): Promise<HighlightItem[]> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT id, doc_key as docKey, page_number as pageNumber, text, color,
                  rects_json as rectsJson, note, created_at as createdAt, updated_at as updatedAt
           FROM highlights
           WHERE doc_key = $1
           ORDER BY page_number ASC, created_at ASC;`,
          [docKey]
        );
        return rows.map((r) => {
          let rects = [];
          try {
            rects = JSON.parse(r.rectsJson);
          } catch {
            rects = [];
          }
          return {
            id: r.id,
            docKey: r.docKey,
            pageNumber: Number(r.pageNumber),
            text: r.text,
            color: r.color,
            rects,
            note: r.note || undefined,
            createdAt: Number(r.createdAt),
            updatedAt: Number(r.updatedAt),
          };
        });
      } catch (err) {
        console.error('Failed to get highlights from SQLite:', err);
      }
    }

    return this.getFallbackCollection<HighlightItem>(FALLBACK_HIGHLIGHTS_KEY)
      .filter((h) => h.docKey === docKey)
      .sort((a, b) => (a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber));
  }

  async saveHighlight(highlight: HighlightItem): Promise<void> {
    await this.init();
    const rectsJson = JSON.stringify(highlight.rects);
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO highlights (id, doc_key, page_number, text, color, rects_json, note, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT(id) DO UPDATE SET
             color = excluded.color,
             note = excluded.note,
             rects_json = excluded.rects_json,
             updated_at = excluded.updated_at;`,
          [
            highlight.id,
            highlight.docKey,
            highlight.pageNumber,
            highlight.text,
            highlight.color,
            rectsJson,
            highlight.note ?? null,
            highlight.createdAt,
            highlight.updatedAt,
          ]
        );
        return;
      } catch (err) {
        console.error('Failed to save highlight in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<HighlightItem>(FALLBACK_HIGHLIGHTS_KEY).filter(
      (h) => h.id !== highlight.id
    );
    items.push(highlight);
    this.setFallbackCollection(FALLBACK_HIGHLIGHTS_KEY, items);
  }

  async deleteHighlight(id: string): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(`DELETE FROM highlights WHERE id = $1;`, [id]);
        return;
      } catch (err) {
        console.error('Failed to delete highlight in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<HighlightItem>(FALLBACK_HIGHLIGHTS_KEY).filter(
      (h) => h.id !== id
    );
    this.setFallbackCollection(FALLBACK_HIGHLIGHTS_KEY, items);
  }

  async getAnnotations(docKey: string): Promise<AnnotationItem[]> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT id, doc_key as docKey, page_number as pageNumber, x, y, content, color,
                  created_at as createdAt, updated_at as updatedAt
           FROM annotations
           WHERE doc_key = $1
           ORDER BY page_number ASC, created_at ASC;`,
          [docKey]
        );
        return rows.map((r) => ({
          id: r.id,
          docKey: r.docKey,
          pageNumber: Number(r.pageNumber),
          x: Number(r.x),
          y: Number(r.y),
          content: r.content,
          color: r.color,
          createdAt: Number(r.createdAt),
          updatedAt: Number(r.updatedAt),
        }));
      } catch (err) {
        console.error('Failed to get annotations from SQLite:', err);
      }
    }

    return this.getFallbackCollection<AnnotationItem>(FALLBACK_ANNOTATIONS_KEY)
      .filter((a) => a.docKey === docKey)
      .sort((a, b) => (a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber));
  }

  async saveAnnotation(annotation: AnnotationItem): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO annotations (id, doc_key, page_number, x, y, content, color, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT(id) DO UPDATE SET
             x = excluded.x,
             y = excluded.y,
             content = excluded.content,
             color = excluded.color,
             updated_at = excluded.updated_at;`,
          [
            annotation.id,
            annotation.docKey,
            annotation.pageNumber,
            annotation.x,
            annotation.y,
            annotation.content,
            annotation.color,
            annotation.createdAt,
            annotation.updatedAt,
          ]
        );
        return;
      } catch (err) {
        console.error('Failed to save annotation in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<AnnotationItem>(FALLBACK_ANNOTATIONS_KEY).filter(
      (a) => a.id !== annotation.id
    );
    items.push(annotation);
    this.setFallbackCollection(FALLBACK_ANNOTATIONS_KEY, items);
  }

  async deleteAnnotation(id: string): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(`DELETE FROM annotations WHERE id = $1;`, [id]);
        return;
      } catch (err) {
        console.error('Failed to delete annotation in SQLite:', err);
      }
    }

    const items = this.getFallbackCollection<AnnotationItem>(FALLBACK_ANNOTATIONS_KEY).filter(
      (a) => a.id !== id
    );
    this.setFallbackCollection(FALLBACK_ANNOTATIONS_KEY, items);
  }

  async getRecentJumps(docKey: string, limit = 25): Promise<JumpPosition[]> {
    await this.init();
    if (this.db) {
      try {
        const rows: any[] = await this.db.select(
          `SELECT id, doc_key as docKey, page_number as pageNumber, label, source, timestamp
           FROM recent_jumps
           WHERE doc_key = $1
           ORDER BY timestamp DESC
           LIMIT $2;`,
          [docKey, limit]
        );
        return rows.map((r) => ({
          id: r.id,
          docKey: r.docKey,
          pageNumber: Number(r.pageNumber),
          label: r.label,
          source: r.source,
          timestamp: Number(r.timestamp),
        }));
      } catch (err) {
        console.error('Failed to get recent jumps from SQLite:', err);
      }
    }

    return this.getFallbackCollection<JumpPosition>(FALLBACK_JUMPS_KEY)
      .filter((j) => j.docKey === docKey)
      .sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, limit);
  }

  async saveJumpPosition(jump: JumpPosition): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(
          `INSERT INTO recent_jumps (id, doc_key, page_number, label, source, timestamp)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT(id) DO UPDATE SET
             page_number = excluded.page_number,
             label = excluded.label,
             source = excluded.source,
             timestamp = excluded.timestamp;`,
          [jump.id, jump.docKey, jump.pageNumber, jump.label, jump.source, jump.timestamp]
        );
        // Keep only the 30 most recent jump entries per document
        await this.db.execute(
          `DELETE FROM recent_jumps
           WHERE doc_key = $1
             AND id NOT IN (
               SELECT id FROM recent_jumps
               WHERE doc_key = $1
               ORDER BY timestamp DESC
               LIMIT 30
             );`,
          [jump.docKey]
        );
        return;
      } catch (err) {
        console.error('Failed to save jump position in SQLite:', err);
      }
    }

    const all = this.getFallbackCollection<JumpPosition>(FALLBACK_JUMPS_KEY);
    const others = all.filter((j) => j.docKey !== jump.docKey);
    const docItems = all
      .filter((j) => j.docKey === jump.docKey && j.id !== jump.id)
      .sort((a, b) => b.timestamp - a.timestamp);
    docItems.unshift(jump);
    this.setFallbackCollection(FALLBACK_JUMPS_KEY, [...others, ...docItems.slice(0, 30)]);
  }

  async clearRecentJumps(docKey: string): Promise<void> {
    await this.init();
    if (this.db) {
      try {
        await this.db.execute(`DELETE FROM recent_jumps WHERE doc_key = $1;`, [docKey]);
        return;
      } catch (err) {
        console.error('Failed to clear recent jumps in SQLite:', err);
      }
    }

    const remaining = this.getFallbackCollection<JumpPosition>(FALLBACK_JUMPS_KEY).filter(
      (j) => j.docKey !== docKey
    );
    this.setFallbackCollection(FALLBACK_JUMPS_KEY, remaining);
  }

  private getFallbackRecentFiles(): RecentFile[] {
    try {
      const raw = localStorage.getItem('aeropdf_recent_files');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private getFallbackCollection<T>(storageKey: string): T[] {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  }

  private setFallbackCollection<T>(storageKey: string, items: T[]): void {
    try {
      localStorage.setItem(storageKey, JSON.stringify(items));
    } catch (err) {
      console.error(`Failed to persist ${storageKey} in localStorage:`, err);
    }
  }
}

export const dbService = new SQLiteDatabaseService();
