import React, { useMemo, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import {
  AnnotationItem,
  BookmarkItem,
  HighlightItem,
  OutlineItem,
  TabItem,
} from '../../types';
import { useAppStore } from '../../store/useAppStore';
import {
  ANNOTATION_COLORS,
  HIGHLIGHT_COLORS,
  exportDocumentNotesToMarkdown,
  findOutlineTitleForPage,
} from '../../utils/geometry';
import { PDFThumbnailsPanel } from './PDFThumbnailsPanel';
import {
  Bookmark,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Edit3,
  Highlighter,
  LayoutGrid,
  ListTree,
  MessageSquare,
  Plus,
  Search,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';

const EMPTY_BOOKMARKS: BookmarkItem[] = [];
const EMPTY_HIGHLIGHTS: HighlightItem[] = [];
const EMPTY_ANNOTATIONS: AnnotationItem[] = [];

interface PDFSidebarProps {
  tab: TabItem;
  doc: pdfjsLib.PDFDocumentProxy;
}

type NotesFilterType = 'all' | 'highlights' | 'annotations';

function filterOutlineTree(items: OutlineItem[], query: string): OutlineItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return items;

  const result: OutlineItem[] = [];
  for (const item of items) {
    const matchingChildren = filterOutlineTree(item.children, q);
    const matchesSelf = item.title.toLowerCase().includes(q);
    if (matchesSelf || matchingChildren.length > 0) {
      result.push({
        ...item,
        children: matchingChildren,
      });
    }
  }
  return result;
}

function collectExpandableIds(items: OutlineItem[]): string[] {
  const ids: string[] = [];
  const visit = (nodes: OutlineItem[]) => {
    for (const n of nodes) {
      if (n.children.length > 0) {
        ids.push(n.id);
        visit(n.children);
      }
    }
  };
  visit(items);
  return ids;
}

function findActiveOutlineId(items: OutlineItem[], currentPage: number): string | null {
  let bestId: string | null = null;
  let bestPage = -1;

  const visit = (nodes: OutlineItem[]) => {
    for (const node of nodes) {
      if (node.pageNumber !== null && node.pageNumber <= currentPage && node.pageNumber >= bestPage) {
        bestPage = node.pageNumber;
        bestId = node.id;
      }
      if (node.children.length > 0) {
        visit(node.children);
      }
    }
  };

  visit(items);
  return bestId;
}

export const PDFSidebar: React.FC<PDFSidebarProps> = ({ tab, doc }) => {
  const {
    pdfSidebarTab,
    setPdfSidebarTab,
    jumpToPage,
    setFocusedItemId,
    addBookmark,
    updateBookmark,
    removeBookmark,
    removeHighlight,
    addAnnotation,
    removeAnnotation,
    activeAnnotationColor,
  } = useAppStore();

  const bookmarks = useAppStore((s) => s.bookmarksByDoc[tab.docKey] ?? EMPTY_BOOKMARKS);
  const highlights = useAppStore((s) => s.highlightsByDoc[tab.docKey] ?? EMPTY_HIGHLIGHTS);
  const annotations = useAppStore((s) => s.annotationsByDoc[tab.docKey] ?? EMPTY_ANNOTATIONS);

  // Outline state
  const [outlineSearch, setOutlineSearch] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(new Set());

  // Bookmark editing state
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [newBookmarkTitle, setNewBookmarkTitle] = useState('');
  const [newBookmarkNote, setNewBookmarkNote] = useState('');
  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(null);
  const [editBookmarkTitle, setEditBookmarkTitle] = useState('');
  const [editBookmarkNote, setEditBookmarkNote] = useState('');

  // Notes / Highlights state
  const [notesFilter, setNotesFilter] = useState<NotesFilterType>('all');
  const [notesSearch, setNotesSearch] = useState('');
  const [exportedCopied, setExportedCopied] = useState(false);

  const filteredOutline = useMemo(
    () => filterOutlineTree(tab.outline, outlineSearch),
    [tab.outline, outlineSearch]
  );

  const expandableOutlineIds = useMemo(() => collectExpandableIds(tab.outline), [tab.outline]);
  const activeOutlineId = useMemo(
    () => findActiveOutlineId(tab.outline, tab.currentPage),
    [tab.outline, tab.currentPage]
  );

  const toggleOutlineNode = (id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderOutlineNodes = (nodes: OutlineItem[], depth = 0): React.ReactNode => {
    return nodes.map((node) => {
      const hasChildren = node.children.length > 0;
      const isExpanded = outlineSearch.trim().length > 0 || !collapsedIds.has(node.id);
      const isActive = activeOutlineId === node.id;

      return (
        <div key={node.id}>
          <div
            className={`group flex items-center gap-1 rounded-md px-1.5 py-1.5 text-xs transition-colors cursor-pointer ${
              isActive
                ? 'bg-indigo-600/15 text-indigo-300 font-medium'
                : 'text-zinc-300 hover:text-zinc-100 hover:bg-zinc-800/70'
            }`}
            style={{ paddingLeft: `${Math.min(depth * 14 + 6, 76)}px` }}
            onClick={() => {
              if (node.pageNumber !== null) {
                jumpToPage(tab.id, node.pageNumber, {
                  source: 'outline',
                  label: node.title,
                });
              }
            }}
            title={node.title}
          >
            {hasChildren ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleOutlineNode(node.id);
                }}
                className="p-0.5 rounded hover:bg-zinc-700/70 text-zinc-500 hover:text-zinc-200 flex-shrink-0"
              >
                {isExpanded ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
              </button>
            ) : (
              <span className="w-4 flex-shrink-0" />
            )}

            <span
              className={`truncate flex-1 ${node.bold ? 'font-semibold' : ''} ${
                node.italic ? 'italic' : ''
              }`}
            >
              {node.title}
            </span>

            {node.pageNumber !== null && (
              <span className="text-[10px] font-mono text-zinc-500 group-hover:text-zinc-400 flex-shrink-0 pl-1">
                {node.pageNumber}
              </span>
            )}
          </div>

          {hasChildren && isExpanded && renderOutlineNodes(node.children, depth + 1)}
        </div>
      );
    });
  };

  // Unified filtered highlights & annotations list
  const combinedNotes = useMemo(() => {
    type CombinedEntry =
      | { kind: 'highlight'; item: HighlightItem }
      | { kind: 'annotation'; item: AnnotationItem };

    const entries: CombinedEntry[] = [];
    if (notesFilter === 'all' || notesFilter === 'highlights') {
      for (const hl of highlights) entries.push({ kind: 'highlight', item: hl });
    }
    if (notesFilter === 'all' || notesFilter === 'annotations') {
      for (const ann of annotations) entries.push({ kind: 'annotation', item: ann });
    }

    const q = notesSearch.trim().toLowerCase();
    const filtered = q
      ? entries.filter((entry) => {
          if (entry.kind === 'highlight') {
            return (
              entry.item.text.toLowerCase().includes(q) ||
              (entry.item.note || '').toLowerCase().includes(q)
            );
          }
          return entry.item.content.toLowerCase().includes(q);
        })
      : entries;

    return filtered.sort((a, b) => {
      if (a.item.pageNumber !== b.item.pageNumber) {
        return a.item.pageNumber - b.item.pageNumber;
      }
      return a.item.createdAt - b.item.createdAt;
    });
  }, [highlights, annotations, notesFilter, notesSearch]);

  const totalNotesCount = highlights.length + annotations.length;

  const openAddBookmarkForm = () => {
    const outlineTitle = findOutlineTitleForPage(tab.outline, tab.currentPage);
    setNewBookmarkTitle(
      outlineTitle ? `${outlineTitle} (p. ${tab.currentPage})` : `Page ${tab.currentPage}`
    );
    setNewBookmarkNote('');
    setAddingBookmark(true);
  };

  const handleCreateBookmark = async (e: React.FormEvent) => {
    e.preventDefault();
    await addBookmark({
      docKey: tab.docKey,
      pageNumber: tab.currentPage,
      title: newBookmarkTitle.trim() || `Page ${tab.currentPage}`,
      note: newBookmarkNote.trim() || undefined,
    });
    setAddingBookmark(false);
    setNewBookmarkTitle('');
    setNewBookmarkNote('');
  };

  const startEditBookmark = (bm: BookmarkItem) => {
    setEditingBookmarkId(bm.id);
    setEditBookmarkTitle(bm.title);
    setEditBookmarkNote(bm.note || '');
  };

  const handleSaveBookmarkEdit = async (e: React.FormEvent, bm: BookmarkItem) => {
    e.preventDefault();
    await updateBookmark(tab.docKey, bm.id, {
      title: editBookmarkTitle,
      note: editBookmarkNote,
    });
    setEditingBookmarkId(null);
  };

  const handleExportMarkdown = async () => {
    const md = exportDocumentNotesToMarkdown({
      fileName: tab.fileName,
      bookmarks,
      highlights,
      annotations,
    });
    try {
      await navigator.clipboard.writeText(md);
      setExportedCopied(true);
      setTimeout(() => setExportedCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy exported notes:', err);
    }
  };

  const handleAddQuickPageNote = async () => {
    const created = await addAnnotation({
      docKey: tab.docKey,
      pageNumber: tab.currentPage,
      x: 0.86,
      y: 0.14,
      content: '',
      color: activeAnnotationColor,
    });
    jumpToPage(tab.id, tab.currentPage, {
      source: 'annotation',
      label: `Note on p.${tab.currentPage}`,
    });
    setFocusedItemId(created.id);
  };

  return (
    <aside className="w-72 border-r border-zinc-800/90 bg-zinc-950/95 flex flex-col flex-shrink-0 select-none z-20">
      {/* Segmented Navigation Tabs */}
      <div className="p-2 border-b border-zinc-800/90 bg-zinc-900/60">
        <div className="grid grid-cols-4 gap-0.5 bg-zinc-950 p-0.5 rounded-lg border border-zinc-800/90">
          <button
            type="button"
            onClick={() => setPdfSidebarTab('thumbnails')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-md text-[10px] font-medium transition-colors ${
              pdfSidebarTab === 'thumbnails'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            title="Page Thumbnails (t)"
          >
            <LayoutGrid className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Pages</span>
          </button>

          <button
            type="button"
            onClick={() => setPdfSidebarTab('outline')}
            className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-md text-[10px] font-medium transition-colors ${
              pdfSidebarTab === 'outline'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            title="Document Outline"
          >
            <ListTree className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Outline</span>
          </button>

          <button
            type="button"
            onClick={() => setPdfSidebarTab('bookmarks')}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-md text-[10px] font-medium transition-colors ${
              pdfSidebarTab === 'bookmarks'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            title="Bookmarks"
          >
            <Bookmark className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Marks</span>
            {bookmarks.length > 0 && (
              <span className="absolute top-0.5 right-1 px-1 rounded-full bg-amber-500/25 text-amber-300 text-[9px] font-mono leading-tight">
                {bookmarks.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setPdfSidebarTab('annotations')}
            className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-md text-[10px] font-medium transition-colors ${
              pdfSidebarTab === 'annotations'
                ? 'bg-zinc-800 text-zinc-100 shadow-sm'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
            title="Highlights & Annotations"
          >
            <Highlighter className="w-3.5 h-3.5 flex-shrink-0" />
            <span>Notes</span>
            {totalNotesCount > 0 && (
              <span className="absolute top-0.5 right-1 px-1 rounded-full bg-indigo-500/25 text-indigo-300 text-[9px] font-mono leading-tight">
                {totalNotesCount}
              </span>
            )}
          </button>
        </div>
      </div>

      {/* TAB 0: PAGE THUMBNAILS */}
      {pdfSidebarTab === 'thumbnails' && <PDFThumbnailsPanel tab={tab} doc={doc} />}

      {/* TAB 1: DOCUMENT OUTLINE */}
      {pdfSidebarTab === 'outline' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          {tab.outline.length > 0 && (
            <div className="p-2.5 border-b border-zinc-800/80 flex items-center gap-1.5">
              <div className="relative flex-1">
                <Search className="w-3 h-3 absolute left-2.5 top-2 text-zinc-500" />
                <input
                  type="text"
                  value={outlineSearch}
                  onChange={(e) => setOutlineSearch(e.target.value)}
                  placeholder="Filter outline..."
                  className="w-full bg-zinc-900 border border-zinc-800 rounded-md pl-7 pr-6 py-1 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-indigo-500/80"
                />
                {outlineSearch && (
                  <button
                    type="button"
                    onClick={() => setOutlineSearch('')}
                    className="absolute right-1.5 top-1.5 text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>

              {expandableOutlineIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    if (collapsedIds.size > 0) {
                      setCollapsedIds(new Set());
                    } else {
                      setCollapsedIds(new Set(expandableOutlineIds));
                    }
                  }}
                  title={collapsedIds.size > 0 ? 'Expand all' : 'Collapse all'}
                  className="px-2 py-1 rounded-md bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
                >
                  {collapsedIds.size > 0 ? 'Expand' : 'Fold'}
                </button>
              )}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-2 space-y-0.5">
            {tab.outline.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center px-4 py-12 gap-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500">
                  <ListTree className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-300">No document outline</p>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    This PDF does not contain an embedded table of contents. Use bookmarks to create your own navigation points.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPdfSidebarTab('bookmarks')}
                  className="mt-1 px-3 py-1.5 rounded-md bg-zinc-800 hover:bg-zinc-700 text-xs text-zinc-200 font-medium transition-colors"
                >
                  Open Bookmarks
                </button>
              </div>
            ) : filteredOutline.length === 0 ? (
              <div className="text-center py-10 text-xs text-zinc-500">
                No matching outline sections.
              </div>
            ) : (
              renderOutlineNodes(filteredOutline)
            )}
          </div>
        </div>
      )}

      {/* TAB 2: BOOKMARKS */}
      {pdfSidebarTab === 'bookmarks' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-2.5 border-b border-zinc-800/80">
            {addingBookmark ? (
              <form onSubmit={handleCreateBookmark} className="space-y-2 bg-zinc-900 p-2.5 rounded-lg border border-zinc-800">
                <div className="flex items-center justify-between text-[11px] font-medium text-zinc-300">
                  <span>Bookmark Page {tab.currentPage}</span>
                  <button
                    type="button"
                    onClick={() => setAddingBookmark(false)}
                    className="text-zinc-500 hover:text-zinc-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <input
                  type="text"
                  value={newBookmarkTitle}
                  onChange={(e) => setNewBookmarkTitle(e.target.value)}
                  placeholder="Bookmark title..."
                  autoFocus
                  className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                />
                <input
                  type="text"
                  value={newBookmarkNote}
                  onChange={(e) => setNewBookmarkNote(e.target.value)}
                  placeholder="Optional note..."
                  className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-300 outline-none focus:border-indigo-500"
                />
                <div className="flex justify-end gap-1.5">
                  <button
                    type="button"
                    onClick={() => setAddingBookmark(false)}
                    className="px-2 py-1 rounded text-[11px] text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium text-white"
                  >
                    Save
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={openAddBookmarkForm}
                className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 transition-colors"
              >
                <Plus className="w-3.5 h-3.5 text-amber-400" />
                <span>Bookmark Page {tab.currentPage}</span>
              </button>
            )}
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {bookmarks.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center px-4 py-12 gap-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500">
                  <Bookmark className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-300">No bookmarks yet</p>
                  <p className="text-[11px] text-zinc-500 leading-relaxed">
                    Press <kbd className="px-1 py-0.5 bg-zinc-800 rounded font-mono text-[10px]">b</kbd> or click the bookmark button to save important pages.
                  </p>
                </div>
              </div>
            ) : (
              bookmarks.map((bm) => {
                const isCurrent = bm.pageNumber === tab.currentPage;
                const isEditing = editingBookmarkId === bm.id;

                if (isEditing) {
                  return (
                    <form
                      key={bm.id}
                      onSubmit={(e) => handleSaveBookmarkEdit(e, bm)}
                      className="p-2.5 rounded-lg bg-zinc-900 border border-indigo-500/40 space-y-2"
                    >
                      <input
                        type="text"
                        value={editBookmarkTitle}
                        onChange={(e) => setEditBookmarkTitle(e.target.value)}
                        autoFocus
                        className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-100 outline-none focus:border-indigo-500"
                      />
                      <input
                        type="text"
                        value={editBookmarkNote}
                        onChange={(e) => setEditBookmarkNote(e.target.value)}
                        placeholder="Optional note..."
                        className="w-full bg-zinc-950 border border-zinc-800 rounded px-2 py-1 text-xs text-zinc-300 outline-none focus:border-indigo-500"
                      />
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setEditingBookmarkId(null)}
                          className="px-2 py-0.5 rounded text-[11px] text-zinc-400 hover:text-zinc-200"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] text-white font-medium"
                        >
                          Save
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={bm.id}
                    onClick={() =>
                      jumpToPage(tab.id, bm.pageNumber, {
                        source: 'bookmark',
                        label: bm.title,
                      })
                    }
                    className={`group rounded-lg p-2.5 border transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-amber-500/10 border-amber-500/35 text-zinc-100'
                        : 'bg-zinc-900/50 border-zinc-800/80 hover:bg-zinc-900 hover:border-zinc-700 text-zinc-200'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Bookmark
                          className={`w-3.5 h-3.5 flex-shrink-0 ${
                            isCurrent ? 'text-amber-400 fill-amber-400' : 'text-amber-500/80'
                          }`}
                        />
                        <span className="text-xs font-medium truncate">{bm.title}</span>
                      </div>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800/90 text-zinc-400 flex-shrink-0">
                        p.{bm.pageNumber}
                      </span>
                    </div>

                    {bm.note && (
                      <p className="text-[11px] text-zinc-400 mt-1.5 pl-5 line-clamp-2">
                        {bm.note}
                      </p>
                    )}

                    <div className="flex items-center justify-end gap-1 mt-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          startEditBookmark(bm);
                        }}
                        title="Edit bookmark"
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-zinc-100"
                      >
                        <Edit3 className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeBookmark(tab.docKey, bm.id);
                        }}
                        title="Remove bookmark"
                        className="p-1 rounded hover:bg-zinc-800 text-zinc-400 hover:text-rose-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* TAB 3: HIGHLIGHTS & ANNOTATIONS */}
      {pdfSidebarTab === 'annotations' && (
        <div className="flex-1 flex flex-col overflow-hidden">
          <div className="p-2.5 border-b border-zinc-800/80 space-y-2">
            {/* Search Box */}
            <div className="relative">
              <Search className="w-3 h-3 absolute left-2.5 top-2 text-zinc-500" />
              <input
                type="text"
                value={notesSearch}
                onChange={(e) => setNotesSearch(e.target.value)}
                placeholder="Search highlights & notes..."
                className="w-full bg-zinc-900 border border-zinc-800 rounded-md pl-7 pr-6 py-1 text-xs text-zinc-200 placeholder-zinc-500 outline-none focus:border-indigo-500/80"
              />
              {notesSearch && (
                <button
                  type="button"
                  onClick={() => setNotesSearch('')}
                  className="absolute right-1.5 top-1.5 text-zinc-500 hover:text-zinc-200"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>

            {/* Filter Pills */}
            <div className="flex items-center justify-between gap-1">
              <div className="flex items-center gap-1">
                {(['all', 'highlights', 'annotations'] as NotesFilterType[]).map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setNotesFilter(mode)}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                      notesFilter === mode
                        ? 'bg-indigo-600/20 text-indigo-300 border border-indigo-500/30'
                        : 'text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/80'
                    }`}
                  >
                    {mode === 'all' ? 'All' : mode === 'highlights' ? 'Highlights' : 'Notes'}
                  </button>
                ))}
              </div>

              {(totalNotesCount > 0 || bookmarks.length > 0) && (
                <button
                  type="button"
                  onClick={handleExportMarkdown}
                  title="Copy all bookmarks, highlights & notes as Markdown"
                  className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium transition-colors ${
                    exportedCopied
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
                  }`}
                >
                  {exportedCopied ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3 h-3" />
                      <span>MD</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Quick Add Note Button */}
            <button
              type="button"
              onClick={handleAddQuickPageNote}
              className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-medium text-zinc-200 transition-colors"
            >
              <Plus className="w-3.5 h-3.5 text-indigo-400" />
              <span>Add Note on Page {tab.currentPage}</span>
            </button>
          </div>

          {/* Combined List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-2">
            {combinedNotes.length === 0 ? (
              <div className="flex flex-col items-center justify-center text-center px-4 py-10 gap-3">
                <div className="w-10 h-10 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-zinc-500">
                  <Highlighter className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-zinc-300">
                    {totalNotesCount === 0 ? 'No highlights or notes yet' : 'No matching entries'}
                  </p>
                  {totalNotesCount === 0 && (
                    <p className="text-[11px] text-zinc-500 leading-relaxed">
                      Select text on any page to highlight it, or press{' '}
                      <kbd className="px-1 py-0.5 bg-zinc-800 rounded font-mono text-[10px]">a</kbd> to
                      place a sticky note annotation.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              combinedNotes.map((entry) => {
                if (entry.kind === 'highlight') {
                  const hl = entry.item;
                  const palette = HIGHLIGHT_COLORS[hl.color] || HIGHLIGHT_COLORS.yellow;
                  return (
                    <div
                      key={hl.id}
                      onClick={() => {
                        jumpToPage(tab.id, hl.pageNumber, {
                          source: 'highlight',
                          label: hl.text.slice(0, 42),
                        });
                        setFocusedItemId(hl.id);
                      }}
                      className="group relative rounded-lg bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/80 hover:border-zinc-700 p-2.5 pl-3.5 transition-colors cursor-pointer overflow-hidden"
                    >
                      <div
                        className="absolute left-0 top-0 bottom-0 w-1"
                        style={{ backgroundColor: palette.swatch }}
                      />

                      <div className="flex items-center justify-between gap-2 mb-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-medium text-zinc-400">
                          <Highlighter className="w-3 h-3" style={{ color: palette.swatch }} />
                          <span>Highlight</span>
                        </div>
                        <div className="flex items-center gap-1">
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                            p.{hl.pageNumber}
                          </span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              removeHighlight(tab.docKey, hl.id);
                            }}
                            title="Delete highlight"
                            className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-zinc-800 text-zinc-500 hover:text-rose-400 transition-opacity"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>

                      <p className="text-xs text-zinc-200 line-clamp-3 leading-relaxed">
                        “{hl.text}”
                      </p>

                      {hl.note && (
                        <div className="mt-2 pt-1.5 border-t border-zinc-800/80 flex items-start gap-1.5 text-[11px] text-zinc-400">
                          <MessageSquare className="w-3 h-3 mt-0.5 flex-shrink-0 text-indigo-400" />
                          <span className="line-clamp-2">{hl.note}</span>
                        </div>
                      )}
                    </div>
                  );
                }

                const ann = entry.item;
                const palette = ANNOTATION_COLORS[ann.color] || ANNOTATION_COLORS.amber;
                return (
                  <div
                    key={ann.id}
                    onClick={() => {
                      jumpToPage(tab.id, ann.pageNumber, {
                        source: 'annotation',
                        label: ann.content.trim().slice(0, 42) || `Note on p.${ann.pageNumber}`,
                      });
                      setFocusedItemId(ann.id);
                    }}
                    className="group relative rounded-lg bg-zinc-900/60 hover:bg-zinc-900 border border-zinc-800/80 hover:border-zinc-700 p-2.5 pl-3.5 transition-colors cursor-pointer overflow-hidden"
                  >
                    <div
                      className="absolute left-0 top-0 bottom-0 w-1"
                      style={{ backgroundColor: palette.swatch }}
                    />

                    <div className="flex items-center justify-between gap-2 mb-1">
                      <div className="flex items-center gap-1.5 text-[10px] font-medium text-zinc-400">
                        <StickyNote className="w-3 h-3" style={{ color: palette.swatch }} />
                        <span>Annotation</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                          p.{ann.pageNumber}
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeAnnotation(tab.docKey, ann.id);
                          }}
                          title="Delete annotation"
                          className="p-0.5 rounded opacity-0 group-hover:opacity-100 hover:bg-zinc-800 text-zinc-500 hover:text-rose-400 transition-opacity"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>

                    <p className="text-xs text-zinc-200 line-clamp-3 leading-relaxed whitespace-pre-wrap">
                      {ann.content.trim() ? (
                        ann.content
                      ) : (
                        <span className="italic text-zinc-500">Empty note — click to edit</span>
                      )}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
