import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { TabItem } from '../../types';
import { pdfService } from '../../services/pdfService';
import { useAppStore } from '../../store/useAppStore';
import { findOutlineTitleForPage } from '../../utils/geometry';
import { Bookmark, Highlighter, LayoutGrid, Rows2, Search } from 'lucide-react';

const EMPTY_LIST: never[] = [];

interface PDFThumbnailsPanelProps {
  tab: TabItem;
  doc: pdfjsLib.PDFDocumentProxy;
}

interface ThumbnailCardProps {
  docId: string;
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  rotation: number;
  aspectRatio: number;
  targetWidth: number;
  isVisible: boolean;
  isActive: boolean;
  isBookmarked: boolean;
  notesCount: number;
  searchMatchCount: number;
  onSelect: (pageNumber: number) => void;
  cardRef: (el: HTMLButtonElement | null) => void;
}

const ThumbnailCard: React.FC<ThumbnailCardProps> = React.memo(
  ({
    docId,
    doc,
    pageNumber,
    rotation,
    aspectRatio,
    targetWidth,
    isVisible,
    isActive,
    isBookmarked,
    notesCount,
    searchMatchCount,
    onSelect,
    cardRef,
  }) => {
    const [src, setSrc] = useState<string | null>(() =>
      pdfService.getCachedThumbnail(docId, pageNumber, rotation, targetWidth) ?? null
    );

    useEffect(() => {
      const cached = pdfService.getCachedThumbnail(docId, pageNumber, rotation, targetWidth);
      if (cached) {
        setSrc(cached);
        return;
      }

      if (!isVisible) return;

      let active = true;
      const task = pdfService.renderThumbnail({
        docId,
        doc,
        pageNumber,
        rotation,
        targetWidth,
      });

      task.promise.then((dataUrl) => {
        if (active && dataUrl) {
          setSrc(dataUrl);
        }
      });

      return () => {
        active = false;
        task.cancel();
      };
    }, [docId, doc, pageNumber, rotation, targetWidth, isVisible]);

    return (
      <button
        ref={cardRef}
        type="button"
        data-thumb-page={pageNumber}
        onClick={() => onSelect(pageNumber)}
        aria-current={isActive ? 'page' : undefined}
        className={`group flex flex-col items-center gap-1.5 p-2 rounded-lg border transition-all focus:outline-none ${
          isActive
            ? 'bg-indigo-600/15 border-indigo-500/70 shadow-md shadow-indigo-950/40'
            : 'bg-zinc-900/40 border-zinc-800/80 hover:bg-zinc-900 hover:border-zinc-700'
        }`}
        style={{ contentVisibility: 'auto' }}
      >
        <div
          className={`relative w-full rounded overflow-hidden bg-zinc-200 shadow-sm transition-transform ${
            isActive ? 'ring-2 ring-indigo-500/80' : 'group-hover:shadow-md'
          }`}
          style={{ aspectRatio: `${aspectRatio}` }}
        >
          {src ? (
            <img
              src={src}
              alt={`Page ${pageNumber}`}
              draggable={false}
              className="w-full h-full object-contain block bg-white"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center bg-zinc-800/70 text-zinc-500">
              <span className="text-[10px] font-mono">{pageNumber}</span>
            </div>
          )}

          {/* Top-left: Search Match Count Badge */}
          {searchMatchCount > 0 && (
            <span
              title={`${searchMatchCount} search ${searchMatchCount === 1 ? 'match' : 'matches'}`}
              className="absolute top-1 left-1 flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-orange-500 text-zinc-950 text-[9px] font-mono font-bold shadow"
            >
              <Search className="w-2.5 h-2.5" />
              {searchMatchCount}
            </span>
          )}

          {/* Top-right: Bookmark Ribbon */}
          {isBookmarked && (
            <span
              title="Bookmarked page"
              className="absolute top-0 right-1.5 bg-amber-500 text-zinc-950 px-1 pt-0.5 pb-1 rounded-b shadow"
            >
              <Bookmark className="w-2.5 h-2.5 fill-current" />
            </span>
          )}

          {/* Bottom-right: Notes / Highlights Badge */}
          {notesCount > 0 && (
            <span
              title={`${notesCount} ${notesCount === 1 ? 'note/highlight' : 'notes/highlights'}`}
              className="absolute bottom-1 right-1 flex items-center gap-0.5 px-1 py-0.5 rounded bg-zinc-950/85 border border-zinc-700/80 text-indigo-300 text-[9px] font-mono shadow"
            >
              <Highlighter className="w-2.5 h-2.5" />
              {notesCount}
            </span>
          )}
        </div>

        <span
          className={`text-[11px] font-mono leading-none px-1.5 py-0.5 rounded ${
            isActive
              ? 'bg-indigo-600 text-white font-semibold'
              : 'text-zinc-400 group-hover:text-zinc-200'
          }`}
        >
          {pageNumber}
        </span>
      </button>
    );
  }
);

ThumbnailCard.displayName = 'ThumbnailCard';

export const PDFThumbnailsPanel: React.FC<PDFThumbnailsPanelProps> = ({ tab, doc }) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Map<number, HTMLButtonElement>>(new Map());
  const [visiblePages, setVisiblePages] = useState<Set<number>>(() => new Set([1, 2, 3, 4, 5, 6]));

  const thumbnailColumns = useAppStore((s) => s.thumbnailColumns);
  const setThumbnailColumns = useAppStore((s) => s.setThumbnailColumns);
  const jumpToPage = useAppStore((s) => s.jumpToPage);

  const bookmarks = useAppStore((s) => s.bookmarksByDoc[tab.docKey] ?? EMPTY_LIST);
  const highlights = useAppStore((s) => s.highlightsByDoc[tab.docKey] ?? EMPTY_LIST);
  const annotations = useAppStore((s) => s.annotationsByDoc[tab.docKey] ?? EMPTY_LIST);
  const tabSearch = useAppStore((s) => s.searchByTab[tab.id]);

  // Precompute per-page badge lookups
  const bookmarkedPages = useMemo(() => {
    const set = new Set<number>();
    for (const b of bookmarks) set.add(b.pageNumber);
    return set;
  }, [bookmarks]);

  const notesCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    for (const h of highlights) map.set(h.pageNumber, (map.get(h.pageNumber) || 0) + 1);
    for (const a of annotations) map.set(a.pageNumber, (map.get(a.pageNumber) || 0) + 1);
    return map;
  }, [highlights, annotations]);

  const searchCountByPage = useMemo(() => {
    const map = new Map<number, number>();
    if (!tabSearch || !tabSearch.isOpen) return map;
    for (const m of tabSearch.matches) {
      map.set(m.pageNumber, (map.get(m.pageNumber) || 0) + 1);
    }
    return map;
  }, [tabSearch]);

  // Observe visible thumbnails within scroll viewport
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;

    const visibilityMap = new Map<number, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const pageNum = Number(entry.target.getAttribute('data-thumb-page'));
          if (!isNaN(pageNum) && visibilityMap.get(pageNum) !== entry.isIntersecting) {
            visibilityMap.set(pageNum, entry.isIntersecting);
            changed = true;
          }
        }
        if (changed) {
          const next = new Set<number>();
          visibilityMap.forEach((vis, page) => {
            if (vis) next.add(page);
          });
          setVisiblePages(next);
        }
      },
      {
        root: container,
        rootMargin: '260px 0px 260px 0px',
        threshold: 0.01,
      }
    );

    itemRefs.current.forEach((el) => observer.observe(el));

    return () => observer.disconnect();
  }, [tab.totalPages, thumbnailColumns]);

  // Smoothly keep the active page thumbnail visible when currentPage changes
  useEffect(() => {
    const activeEl = itemRefs.current.get(tab.currentPage);
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [tab.currentPage]);

  const isTransposed = (tab.rotation / 90) % 2 !== 0;
  const targetWidth = thumbnailColumns === 2 ? 104 : 188;

  const handleSelectPage = (pageNumber: number) => {
    const outlineTitle = findOutlineTitleForPage(tab.outline, pageNumber);
    jumpToPage(tab.id, pageNumber, {
      source: 'thumbnail',
      label: outlineTitle ? `${outlineTitle} (p.${pageNumber})` : `Page ${pageNumber}`,
    });
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      {/* Compact Header with Density Toggle */}
      <div className="px-2.5 py-2 border-b border-zinc-800/80 flex items-center justify-between text-[11px] text-zinc-400">
        <span className="font-mono">
          {tab.currentPage} / {tab.totalPages} {tab.totalPages === 1 ? 'page' : 'pages'}
        </span>

        <div className="flex items-center gap-0.5 bg-zinc-900 p-0.5 rounded-md border border-zinc-800">
          <button
            type="button"
            onClick={() => setThumbnailColumns(1)}
            title="Single-column large thumbnails"
            className={`p-1 rounded transition-colors ${
              thumbnailColumns === 1
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <Rows2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setThumbnailColumns(2)}
            title="Two-column compact thumbnail grid"
            className={`p-1 rounded transition-colors ${
              thumbnailColumns === 2
                ? 'bg-zinc-800 text-zinc-100'
                : 'text-zinc-500 hover:text-zinc-200'
            }`}
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Virtualized Scrollable Thumbnail Grid */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto p-2.5"
      >
        <div
          className={
            thumbnailColumns === 2
              ? 'grid grid-cols-2 gap-2'
              : 'flex flex-col gap-2.5 px-2'
          }
        >
          {Array.from({ length: tab.totalPages }, (_, i) => i + 1).map((pageNum) => {
            const dim = tab.pageDimensions[pageNum - 1] || tab.pageDimensions[0] || {
              width: 595,
              height: 842,
            };
            const w = isTransposed ? dim.height : dim.width;
            const h = isTransposed ? dim.width : dim.height;
            const aspectRatio = Math.max(0.4, Math.min(2.4, w / Math.max(1, h)));

            return (
              <ThumbnailCard
                key={pageNum}
                docId={tab.id}
                doc={doc}
                pageNumber={pageNum}
                rotation={tab.rotation}
                aspectRatio={aspectRatio}
                targetWidth={targetWidth}
                isVisible={visiblePages.has(pageNum)}
                isActive={tab.currentPage === pageNum}
                isBookmarked={bookmarkedPages.has(pageNum)}
                notesCount={notesCountByPage.get(pageNum) || 0}
                searchMatchCount={searchCountByPage.get(pageNum) || 0}
                onSelect={handleSelectPage}
                cardRef={(el) => {
                  if (el) itemRefs.current.set(pageNum, el);
                  else itemRefs.current.delete(pageNum);
                }}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
