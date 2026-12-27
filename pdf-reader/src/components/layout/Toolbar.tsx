import React, { useState, useEffect } from 'react';
import { useAppStore } from '../../store/useAppStore';
import { fileService } from '../../services/fileService';
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  ZoomIn,
  ZoomOut,
  RotateCw,
  RotateCcw,
  BookOpen,
  FileText,
  AlignJustify,
  Keyboard,
  Eye,
  Columns,
  Code2,
  PanelLeft,
  Bookmark,
  MousePointer2,
  Highlighter,
  StickyNote,
  Search,
  ArrowLeft,
  ArrowRight,
  History,
  ListTree,
  LayoutGrid,
  Hash,
  Compass,
  Trash2,
} from 'lucide-react';
import { JumpPosition, JumpSource, ZoomMode } from '../../types';
import { HIGHLIGHT_COLORS, HIGHLIGHT_COLOR_LIST, findOutlineTitleForPage } from '../../utils/geometry';

const EMPTY_BOOKMARKS: never[] = [];
const EMPTY_JUMPS: JumpPosition[] = [];

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return 'just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function renderJumpSourceIcon(source: JumpSource): React.ReactNode {
  switch (source) {
    case 'outline':
      return <ListTree className="w-3 h-3 text-indigo-400 flex-shrink-0" />;
    case 'bookmark':
      return <Bookmark className="w-3 h-3 text-amber-400 flex-shrink-0" />;
    case 'search':
      return <Search className="w-3 h-3 text-orange-400 flex-shrink-0" />;
    case 'thumbnail':
      return <LayoutGrid className="w-3 h-3 text-sky-400 flex-shrink-0" />;
    case 'highlight':
      return <Highlighter className="w-3 h-3 text-yellow-400 flex-shrink-0" />;
    case 'annotation':
      return <StickyNote className="w-3 h-3 text-emerald-400 flex-shrink-0" />;
    case 'page-input':
      return <Hash className="w-3 h-3 text-zinc-400 flex-shrink-0" />;
    default:
      return <Compass className="w-3 h-3 text-zinc-400 flex-shrink-0" />;
  }
}

interface ToolbarProps {
  onOpenShortcutsModal: () => void;
}

export const Toolbar: React.FC<ToolbarProps> = ({ onOpenShortcutsModal }) => {
  const {
    tabs,
    activeTabId,
    setCurrentPage,
    jumpToPage,
    jumpBack,
    jumpForward,
    jumpToHistoryIndex,
    clearRecentJumps,
    setZoomMode,
    zoomIn,
    zoomOut,
    rotateClockwise,
    rotateCounterClockwise,
    setViewMode,
    setMarkdownViewMode,
    openDocument,
    pdfSidebarOpen,
    togglePdfSidebar,
    pdfToolMode,
    setPdfToolMode,
    activeHighlightColor,
    setActiveHighlightColor,
    togglePageBookmark,
    openSearch,
    closeSearch,
  } = useAppStore();

  const activeTab = tabs.find((t) => t.id === activeTabId);
  const activeBookmarks = useAppStore((s) =>
    activeTab ? (s.bookmarksByDoc[activeTab.docKey] ?? EMPTY_BOOKMARKS) : EMPTY_BOOKMARKS
  );
  const activeRecentJumps = useAppStore((s) =>
    activeTab ? (s.recentJumpsByDoc[activeTab.docKey] ?? EMPTY_JUMPS) : EMPTY_JUMPS
  );
  const activeSearch = useAppStore((s) =>
    activeTab ? s.searchByTab[activeTab.id] : undefined
  );

  const [pageInput, setPageInput] = useState<string>('1');
  const [colorMenuOpen, setColorMenuOpen] = useState(false);
  const [jumpMenuOpen, setJumpMenuOpen] = useState(false);

  useEffect(() => {
    if (activeTab) {
      setPageInput(String(activeTab.currentPage));
    }
  }, [activeTab?.currentPage]);

  useEffect(() => {
    if (!colorMenuOpen && !jumpMenuOpen) return;
    const handleOutside = () => {
      setColorMenuOpen(false);
      setJumpMenuOpen(false);
    };
    window.addEventListener('click', handleOutside);
    return () => window.removeEventListener('click', handleOutside);
  }, [colorMenuOpen, jumpMenuOpen]);

  const handleOpenFile = async () => {
    try {
      const file = await fileService.openFileDialog();
      if (file) {
        await openDocument(file);
      }
    } catch (err) {
      console.error('Failed to open file:', err);
    }
  };

  const handlePageSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTab) return;
    const p = parseInt(pageInput, 10);
    if (!isNaN(p) && p !== activeTab.currentPage) {
      const clamped = Math.min(Math.max(1, p), activeTab.totalPages);
      const outlineTitle = findOutlineTitleForPage(activeTab.outline, clamped);
      jumpToPage(activeTab.id, clamped, {
        source: 'page-input',
        label: outlineTitle ? `${outlineTitle} (p.${clamped})` : `Page ${clamped}`,
      });
    } else if (!isNaN(p)) {
      setPageInput(String(activeTab.currentPage));
    }
  };

  const isMarkdown = activeTab?.fileType === 'markdown';
  const isCurrentPageBookmarked = Boolean(
    activeTab &&
      !isMarkdown &&
      activeBookmarks.some((bm) => bm.pageNumber === activeTab.currentPage)
  );
  const activeColorCfg = HIGHLIGHT_COLORS[activeHighlightColor] || HIGHLIGHT_COLORS.yellow;

  const canGoBack = Boolean(
    activeTab &&
      !isMarkdown &&
      (activeTab.jumpHistoryIndex > 0 ||
        (activeTab.jumpHistory[activeTab.jumpHistoryIndex] &&
          activeTab.jumpHistory[activeTab.jumpHistoryIndex].pageNumber !== activeTab.currentPage))
  );
  const canGoForward = Boolean(
    activeTab &&
      !isMarkdown &&
      activeTab.jumpHistoryIndex < activeTab.jumpHistory.length - 1
  );

  // Saved jumps from previous sessions not already present in the live session stack
  const sessionJumpIds = new Set((activeTab?.jumpHistory || []).map((j) => j.id));
  const savedPastJumps = activeRecentJumps.filter((j) => !sessionJumpIds.has(j.id));
  const isSearchOpen = Boolean(activeSearch?.isOpen);
  const searchMatchCount = activeSearch?.matches.length ?? 0;

  return (
    <div className="flex items-center justify-between h-11 bg-zinc-900 border-b border-zinc-800 px-3 select-none text-zinc-300 gap-2">
      {/* Left Section: File Actions, Sidebar Toggle, Page Navigation, Bookmark */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={handleOpenFile}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700/80 text-xs font-medium text-zinc-200 transition-colors border border-zinc-700/60 shadow-sm"
          title="Open file (Ctrl+O)"
        >
          <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
          <span className="hidden sm:inline">Open</span>
        </button>

        {activeTab && !isMarkdown && (
          <>
            <button
              onClick={togglePdfSidebar}
              className={`p-1.5 rounded-md transition-colors border ${
                pdfSidebarOpen
                  ? 'bg-indigo-600/20 text-indigo-300 border-indigo-500/30'
                  : 'bg-transparent border-transparent text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
              }`}
              title="Toggle Pages, Outline, Bookmarks & Notes Sidebar (s)"
            >
              <PanelLeft className="w-4 h-4" />
            </button>

            {/* Jump History: Back, Forward & Recent Jump Positions */}
            <div className="relative flex items-center gap-0.5 ml-0.5 border-l border-zinc-800 pl-1.5">
              <button
                type="button"
                onClick={() => jumpBack(activeTab.id)}
                disabled={!canGoBack}
                title="Jump Back (Alt+Left or [)"
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-25 text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => jumpForward(activeTab.id)}
                disabled={!canGoForward}
                title="Jump Forward (Alt+Right or ])"
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-25 text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setColorMenuOpen(false);
                  setJumpMenuOpen((prev) => !prev);
                }}
                title="Recent Jump Positions"
                className={`p-1 rounded transition-colors ${
                  jumpMenuOpen
                    ? 'bg-indigo-600/20 text-indigo-300'
                    : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                }`}
              >
                <History className="w-3.5 h-3.5" />
              </button>

              {/* Recent Jump Positions Popover */}
              {jumpMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-full left-0 mt-1.5 z-50 w-72 bg-zinc-900/95 backdrop-blur-md border border-zinc-700/80 rounded-xl shadow-2xl overflow-hidden text-zinc-100"
                >
                  <div className="px-3 py-2 border-b border-zinc-800 flex items-center justify-between">
                    <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                      <History className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Recent Jump Positions</span>
                    </div>
                    {(activeTab.jumpHistory.length > 1 || savedPastJumps.length > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          clearRecentJumps(activeTab.docKey, activeTab.id);
                          setJumpMenuOpen(false);
                        }}
                        title="Clear jump history"
                        className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] text-zinc-400 hover:text-rose-400 hover:bg-zinc-800 transition-colors"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Clear</span>
                      </button>
                    )}
                  </div>

                  <div className="max-h-72 overflow-y-auto p-1.5 space-y-1">
                    {activeTab.jumpHistory.length <= 1 && savedPastJumps.length === 0 ? (
                      <div className="px-3 py-6 text-center text-[11px] text-zinc-500 leading-relaxed">
                        Jump via outline, thumbnails, search, bookmarks, or page input to build your trail.
                      </div>
                    ) : (
                      <>
                        {activeTab.jumpHistory.length > 0 && (
                          <div className="space-y-0.5">
                            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              Session Trail
                            </div>
                            {[...activeTab.jumpHistory]
                              .map((entry, idx) => ({ entry, idx }))
                              .reverse()
                              .map(({ entry, idx }) => {
                                const isCurrent = idx === activeTab.jumpHistoryIndex;
                                const isForward = idx > activeTab.jumpHistoryIndex;
                                return (
                                  <button
                                    key={entry.id}
                                    type="button"
                                    onClick={() => {
                                      jumpToHistoryIndex(activeTab.id, idx);
                                      setJumpMenuOpen(false);
                                    }}
                                    className={`w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                                      isCurrent
                                        ? 'bg-indigo-600/20 border border-indigo-500/40 text-zinc-100'
                                        : isForward
                                          ? 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800/70 opacity-75'
                                          : 'text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800/70'
                                    }`}
                                  >
                                    <div className="flex items-center gap-2 min-w-0">
                                      {renderJumpSourceIcon(entry.source)}
                                      <div className="min-w-0">
                                        <div className="truncate font-medium text-[11px]">
                                          {entry.label}
                                        </div>
                                        <div className="text-[10px] text-zinc-500">
                                          {isCurrent
                                            ? 'Current position'
                                            : isForward
                                              ? `Forward · ${formatRelativeTime(entry.timestamp)}`
                                              : formatRelativeTime(entry.timestamp)}
                                        </div>
                                      </div>
                                    </div>
                                    <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300 flex-shrink-0">
                                      p.{entry.pageNumber}
                                    </span>
                                  </button>
                                );
                              })}
                          </div>
                        )}

                        {savedPastJumps.length > 0 && (
                          <div className="space-y-0.5 pt-1 border-t border-zinc-800/80">
                            <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-zinc-500">
                              Previous Sessions
                            </div>
                            {savedPastJumps.slice(0, 8).map((entry) => (
                              <button
                                key={entry.id}
                                type="button"
                                onClick={() => {
                                  jumpToPage(activeTab.id, entry.pageNumber, {
                                    source: entry.source,
                                    label: entry.label,
                                  });
                                  setJumpMenuOpen(false);
                                }}
                                className="w-full text-left px-2 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800/70 transition-colors"
                              >
                                <div className="flex items-center gap-2 min-w-0">
                                  {renderJumpSourceIcon(entry.source)}
                                  <span className="truncate text-[11px]">{entry.label}</span>
                                </div>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 flex-shrink-0">
                                  p.{entry.pageNumber}
                                </span>
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  <div className="px-3 py-1.5 bg-zinc-950/80 border-t border-zinc-800 flex items-center justify-between text-[10px] text-zinc-500">
                    <span>Navigate trail</span>
                    <span className="font-mono">Alt+← / Alt+→ · [ / ]</span>
                  </div>
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 ml-0.5 border-l border-zinc-800 pl-2">
              <button
                onClick={() => setCurrentPage(activeTab.id, activeTab.currentPage - 1)}
                disabled={activeTab.currentPage <= 1}
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400 hover:text-zinc-100 transition-colors"
                title="Previous Page (Left Arrow, Page Up)"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <form onSubmit={handlePageSubmit} className="flex items-center gap-1">
                <input
                  type="text"
                  value={pageInput}
                  onChange={(e) => setPageInput(e.target.value)}
                  onBlur={handlePageSubmit}
                  className="w-11 h-6 text-center text-xs font-mono font-medium bg-zinc-950 border border-zinc-750 rounded text-zinc-100 focus:outline-none focus:border-indigo-500 transition-colors"
                />
                <span className="text-xs text-zinc-400 font-mono">/ {activeTab.totalPages}</span>
              </form>

              <button
                onClick={() => setCurrentPage(activeTab.id, activeTab.currentPage + 1)}
                disabled={activeTab.currentPage >= activeTab.totalPages}
                className="p-1 rounded hover:bg-zinc-800 disabled:opacity-30 text-zinc-400 hover:text-zinc-100 transition-colors"
                title="Next Page (Right Arrow, Page Down)"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <button
              onClick={() => togglePageBookmark(activeTab.id)}
              title={isCurrentPageBookmarked ? 'Remove bookmark on this page (b)' : 'Bookmark this page (b)'}
              className={`p-1.5 rounded-md transition-colors ${
                isCurrentPageBookmarked
                  ? 'bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
              }`}
            >
              <Bookmark className={`w-4 h-4 ${isCurrentPageBookmarked ? 'fill-current' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() =>
                isSearchOpen ? closeSearch(activeTab.id) : openSearch(activeTab.id)
              }
              title="Find in PDF (Ctrl+F or /)"
              className={`relative flex items-center gap-1 p-1.5 rounded-md transition-colors ${
                isSearchOpen
                  ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                  : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 border border-transparent'
              }`}
            >
              <Search className="w-3.5 h-3.5" />
              {isSearchOpen && searchMatchCount > 0 && (
                <span className="text-[10px] font-mono text-indigo-200">{searchMatchCount}</span>
              )}
            </button>
          </>
        )}
      </div>

      {/* Center Section: View Mode & PDF Annotation Tools */}
      {activeTab && (
        isMarkdown ? (
          <div className="flex items-center gap-0.5 bg-zinc-950 p-0.5 rounded-md border border-zinc-800">
            <button
              onClick={() => setMarkdownViewMode(activeTab.id, 'rendered')}
              title="Rendered Markdown Preview (1)"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                (activeTab.markdownViewMode || 'rendered') === 'rendered'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span>Preview</span>
            </button>

            <button
              onClick={() => setMarkdownViewMode(activeTab.id, 'split')}
              title="Side-by-side Split View (2)"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                activeTab.markdownViewMode === 'split'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Columns className="w-3.5 h-3.5" />
              <span>Split</span>
            </button>

            <button
              onClick={() => setMarkdownViewMode(activeTab.id, 'raw')}
              title="Raw Markdown Source (3)"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-xs transition-colors ${
                activeTab.markdownViewMode === 'raw'
                  ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Source</span>
            </button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {/* Layout Mode Switcher */}
            <div className="flex items-center gap-0.5 bg-zinc-950 p-0.5 rounded-md border border-zinc-800">
              <button
                onClick={() => setViewMode(activeTab.id, 'continuous')}
                title="Continuous Vertical Scroll (1)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                  activeTab.viewMode === 'continuous'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <AlignJustify className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Continuous</span>
              </button>

              <button
                onClick={() => setViewMode(activeTab.id, 'single')}
                title="Single Page View (2)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                  activeTab.viewMode === 'single'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Single</span>
              </button>

              <button
                onClick={() => setViewMode(activeTab.id, 'two-page')}
                title="Two-Page Book Spread (3)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                  activeTab.viewMode === 'two-page'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">Two-Page</span>
              </button>
            </div>

            {/* Interactive Tools: Select, Highlight, Annotate */}
            <div className="relative flex items-center gap-0.5 bg-zinc-950 p-0.5 rounded-md border border-zinc-800">
              <button
                onClick={() => setPdfToolMode('select')}
                title="Text Select Tool (Esc)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                  pdfToolMode === 'select'
                    ? 'bg-zinc-800 text-zinc-100 shadow-sm font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <MousePointer2 className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Select</span>
              </button>

              <div className="flex items-center">
                <button
                  onClick={() =>
                    setPdfToolMode(pdfToolMode === 'highlight' ? 'select' : 'highlight')
                  }
                  title="Highlighter Mode (h)"
                  className={`flex items-center gap-1 px-2 py-1 rounded-l text-xs transition-colors ${
                    pdfToolMode === 'highlight'
                      ? 'bg-indigo-600/25 text-indigo-200 shadow-sm font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Highlighter className="w-3.5 h-3.5" style={{ color: activeColorCfg.swatch }} />
                  <span className="hidden xl:inline">Highlight</span>
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setJumpMenuOpen(false);
                    setColorMenuOpen((prev) => !prev);
                  }}
                  title="Choose highlight color"
                  className={`px-1 py-1.5 rounded-r transition-colors ${
                    pdfToolMode === 'highlight'
                      ? 'bg-indigo-600/25 hover:bg-indigo-600/35'
                      : 'hover:bg-zinc-800'
                  }`}
                >
                  <span
                    className="block w-2.5 h-2.5 rounded-full border border-black/30"
                    style={{ backgroundColor: activeColorCfg.swatch }}
                  />
                </button>
              </div>

              <button
                onClick={() =>
                  setPdfToolMode(pdfToolMode === 'annotate' ? 'select' : 'annotate')
                }
                title="Sticky Note Annotation Tool (a)"
                className={`flex items-center gap-1 px-2 py-1 rounded text-xs transition-colors ${
                  pdfToolMode === 'annotate'
                    ? 'bg-indigo-600/25 text-indigo-200 shadow-sm font-medium'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <StickyNote className="w-3.5 h-3.5" />
                <span className="hidden xl:inline">Note</span>
              </button>

              {/* Highlight Color Swatch Dropdown */}
              {colorMenuOpen && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-full left-1/2 -translate-x-1/2 mt-1.5 z-50 bg-zinc-900 border border-zinc-700 rounded-lg shadow-2xl p-2 flex items-center gap-1.5"
                >
                  {HIGHLIGHT_COLOR_LIST.map((color) => {
                    const cfg = HIGHLIGHT_COLORS[color];
                    const selected = activeHighlightColor === color;
                    return (
                      <button
                        key={color}
                        type="button"
                        onClick={() => {
                          setActiveHighlightColor(color);
                          setPdfToolMode('highlight');
                          setColorMenuOpen(false);
                        }}
                        title={cfg.label}
                        className={`w-5 h-5 rounded-full transition-transform ${
                          selected ? 'ring-2 ring-white scale-110' : 'hover:scale-110'
                        }`}
                        style={{ backgroundColor: cfg.swatch }}
                      />
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )
      )}

      {/* Right Section: Zoom & Rotation Controls */}
      {activeTab ? (
        <div className="flex items-center gap-1.5">
          {/* Zoom controls */}
          <div className="flex items-center gap-1 bg-zinc-950 px-1 py-0.5 rounded-md border border-zinc-800">
            <button
              onClick={() => zoomOut(activeTab.id)}
              title="Zoom Out (Ctrl+-)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <select
              value={activeTab.zoomMode === 'custom' ? `${Math.round(activeTab.zoomLevel * 100)}%` : activeTab.zoomMode}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'fit-width' || val === 'fit-page') {
                  setZoomMode(activeTab.id, val as ZoomMode);
                } else {
                  const level = parseFloat(val) / 100;
                  setZoomMode(activeTab.id, 'custom', level);
                }
              }}
              className="bg-transparent text-xs font-mono font-medium text-zinc-200 border-none outline-none cursor-pointer px-1 text-center"
            >
              {!isMarkdown && (
                <>
                  <option value="fit-width" className="bg-zinc-900 text-zinc-100">Fit Width</option>
                  <option value="fit-page" className="bg-zinc-900 text-zinc-100">Fit Page</option>
                </>
              )}
              <option value="50%" className="bg-zinc-900 text-zinc-100">50%</option>
              <option value="75%" className="bg-zinc-900 text-zinc-100">75%</option>
              <option value="90%" className="bg-zinc-900 text-zinc-100">90%</option>
              <option value="100%" className="bg-zinc-900 text-zinc-100">100%</option>
              <option value="110%" className="bg-zinc-900 text-zinc-100">110%</option>
              <option value="125%" className="bg-zinc-900 text-zinc-100">125%</option>
              <option value="150%" className="bg-zinc-900 text-zinc-100">150%</option>
              <option value="200%" className="bg-zinc-900 text-zinc-100">200%</option>
              <option value="300%" className="bg-zinc-900 text-zinc-100">300%</option>
            </select>

            <button
              onClick={() => zoomIn(activeTab.id)}
              title="Zoom In (Ctrl++)"
              className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Rotation controls (PDF only) */}
          {!isMarkdown && (
            <div className="flex items-center gap-0.5 border-l border-zinc-800 pl-1.5">
              <button
                onClick={() => rotateCounterClockwise(activeTab.id)}
                title="Rotate Counter-Clockwise (R)"
                className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => rotateClockwise(activeTab.id)}
                title="Rotate Clockwise (r)"
                className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors"
              >
                <RotateCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Shortcuts Help */}
          <button
            onClick={onOpenShortcutsModal}
            title="Keyboard Shortcuts (?)"
            className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors ml-1"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1">
          <button
            onClick={onOpenShortcutsModal}
            title="Keyboard Shortcuts (?)"
            className="p-1.5 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100 transition-colors"
          >
            <Keyboard className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
};
