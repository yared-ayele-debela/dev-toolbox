# AeroPDF

AeroPDF is a keyboard-driven desktop PDF and Markdown reader built with Tauri 2, Rust, React 19, and TypeScript.


## Screenshots

![AeroPDF screenshot 1](docs/image-copy.png)

![AeroPDF screenshot 2](docs/image-copy-2.png)

![AeroPDF screenshot 3](docs/image-copy-3.png)

## Features

- PDF viewing with `pdfjs-dist`
- Virtualized canvas rendering and selectable PDF text layers
- Full-text PDF and Markdown search with match highlighting, case/whole-word options, and results list
- Virtualized page thumbnails panel with 1-column and 2-column grid layouts and page status badges
- Recent jump positions with Back/Forward navigation trail and persistent per-document history
- Document outlines (PDF table of contents tree and Markdown headings)
- Multi-color PDF text highlights with optional attached notes
- Draggable sticky-note page annotations with color coding and Markdown export
- Persistent page and section bookmarks stored in SQLite
- Single-page, continuous, and two-page PDF layouts
- Fit-width and fit-page zoom modes
- PDF rotation and page navigation
- Markdown rendered, split, and raw modes
- Markdown table of contents and syntax highlighting
- Tabbed document browsing
- Drag-and-drop and file-dialog opening
- Recent-file and reading-state storage through SQLite
- Opening files passed as command-line arguments
- Keyboard navigation and a shortcuts reference

## Requirements

- Node.js 18+
- `pnpm`
- Rust toolchain
- Linux GTK and WebKit dependencies

```bash
sudo apt update
sudo apt install -y \
  libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
```

## Installation and Development

Install frontend dependencies:

```bash
pnpm install
```

Start the desktop app with hot reload:

```bash
pnpm tauri dev
```

Build a release binary and bundles:

```bash
pnpm tauri build
```

Generated bundles are written under:

```text
src-tauri/target/release/bundle/
```

The Tauri configuration creates PDF and Markdown file associations.

## Usage

Open the app, use the toolbar's open action, or drag a supported file into the window:

- PDF files: `.pdf`
- Markdown files: `.md` or `.markdown`

You can also pass a file path when launching the desktop binary:

```bash
./src-tauri/target/debug/pdfreader /path/to/document.pdf
./src-tauri/target/debug/pdfreader /path/to/notes.md
```

## Keyboard Shortcuts

| Shortcut | Action |
|---|---|
| `Ctrl+O` | Open a file |
| `Ctrl+W` | Close the active tab |
| `Ctrl+F` | Search in active document |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch tabs |
| `Ctrl++` / `Ctrl+-` | Zoom in or out |
| `Ctrl+0` | Reset zoom |
| `?` | Open the shortcuts dialog |

PDF navigation:

| Key | Action |
|---|---|
| `j`, `ArrowRight`, `PageDown` | Next page |
| `k`, `ArrowLeft`, `PageUp` | Previous page |
| `Home` / `End` | First / last page |
| `w` | Fit width |
| `p` | Fit page |
| `1` / `2` / `3` | Continuous / single / two-page mode |
| `r` / `R` | Rotate clockwise / counter-clockwise |
| `s` | Toggle Pages, Outline, Bookmarks & Notes sidebar |
| `t` | Toggle Page Thumbnails panel |
| `/` | Open full-text PDF search |
| `F3` / `Shift+F3` | Next / previous search match |
| `Alt+ArrowLeft` or `[` | Jump back to previous position |
| `Alt+ArrowRight` or `]` | Jump forward in jump history |
| `b` | Bookmark / unbookmark current page |
| `h` | Toggle Highlighter tool mode |
| `a` | Toggle Sticky Note Annotation tool mode |
| `Esc` | Close search / return to Select tool |

Markdown navigation:

| Key | Action |
|---|---|
| `j` / `k` | Scroll down / up |
| `PageDown` / `PageUp` | Scroll one section |
| `Home` / `End` | Start / end of document |
| `1` / `2` / `3` | Rendered / split / raw mode |

## Project Layout

```text
src/
  App.tsx                  # Main React application
  components/layout/       # Tab and toolbar UI
  components/viewer/       # PDF and Markdown viewers
  hooks/                   # Keyboard navigation
  services/                # File, PDF, and Markdown services
  store/                   # Zustand application state
  db/                      # SQLite integration
src-tauri/
  src/lib.rs               # Rust/Tauri commands
  tauri.conf.json          # Desktop, bundle, and file association settings
```

## Validation

```bash
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
```
