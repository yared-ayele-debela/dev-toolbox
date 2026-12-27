Here are practical feature upgrades that would make Dev-Toolbox feel like a polished productivity suite rather than five separate utilities.

AeroPDF
Add document outlines, annotations, highlights, and bookmarks.
Add search, page thumbnails, and recent jump positions.
Preserve reading progress and tab state across restarts.
Add print, export, and file-deduplication support.
Support password-protected PDFs and encrypted PDF metadata.
Add OCR for scanned PDFs.
Introduce split-document comparison and link/document navigation.
Improve Markdown with Mermaid, KaTeX, TOC anchoring, and custom themes.
Add plugins or export templates for developer documentation.
Package Linux, Windows, and macOS releases with automatic updates.
ClipMgr
Add encrypted-at-rest storage by default.
Support image, file-path, and rich-text clipboard entries.
Add clipboard collections, tags, and saved searches.
Improve secret handling with configurable secret categories and redaction previews.
Add merge/split for repeated clipboard items.
Add remote synchronization with end-to-end encryption.
Support import/export of specific collections instead of the entire database.
Add context based on application, browser domain, or project.
Introduce configurable retention policies per content type.
Provide a system tray status and maintenance interface.
QuickLaunch
Add a plugin API for custom result sources and actions.
Add result actions such as open, copy path, reveal in Files, run in terminal, or open VS Code.
Support calculated actions, shell snippets, environment variables, and macros.
Add time-based and context-based ranking.
Let users create aliases and abbreviations.
Add bookmarks, notes, and executable system configuration commands.
Support keyboard-driven actions on multiple selected items.
Index recently used files and terminal directories.
Add Wayland-first behavior with fewer GNOME assumptions.
Add an interactive settings and configuration UI.
File Auto-Organizer
Add folder-specific profiles and rules.
Support filename, MIME type, regex, and content-based rules.
Provide previewable operations and undo.
Add scheduled or maintenance-mode scans.
Detect same-file duplicates using hashes.
Support symlinks and conflict-safe cross-filesystem moves.
Add archive extraction and automatic cleanup rules.
Add notification controls and per-category logging.
Support cloud mounts and removable devices safely.
Add a GTK or web-based rule editor.
Personal Vault
Support public-key sharing and split recovery keys.
Add multiple vault identities or profiles.
Create encrypted backups without storing plaintext archives.
Improve secure deletion with documented platform limitations.
Add versioned containers and automatic cloud-safe backups.
Support keyfiles and hardware-backed keys.
Add cryptographic format upgrades and multi-format compatibility.
Add corruption reports showing exactly which chunks failed.
Build a graphical decrypt/list interface.
Add integrity verification without exposing filenames.
High-value suite-wide improvements
Create a shared settings UI and central service manager.
Add desktop notifications for failures and important actions.
Add structured logging and a unified diagnostic command.
Publish machine-readable JSON output for automation.
Use IPC consistently and improve daemon error reporting.
Create extension APIs for each tool.
Add an application tray showing service health.
Add backups and migration tools for stored data.
Ensure each tool has reliable packaging and automatic updates.
Add end-to-end tests for X11, Wayland, systemd, and desktop packaging.
Recommended roadmap
Phase 1: Reliability

Improve tests, packaging, migration, logging, and configuration validation.
Add undo and destructive-operation confirmations.
Phase 2: Usability

Add a unified GTK settings application.
Add keyboard shortcuts and searchable documentation.
Improve tray and systemd status feedback.
Phase 3: Integration

Open vaults from QuickLaunch.
Send ClipMgr text to AeroPDF or Personal Vault.
Let QuickLaunch create organized-file rules.
Let AeroPDF index recent documents in QuickLaunch.
Phase 4: Advanced features

Optional encrypted synchronization.
Plugins and automation APIs.
Cross-platform support.
Signed releases and automatic updates.
