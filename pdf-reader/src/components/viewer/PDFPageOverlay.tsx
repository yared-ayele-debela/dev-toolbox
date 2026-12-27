import React, { useEffect, useRef, useState } from 'react';
import {
  AnnotationColor,
  AnnotationItem,
  HighlightColor,
  HighlightItem,
  NormalizedRect,
  SearchMatch,
} from '../../types';
import { useAppStore } from '../../store/useAppStore';
import {
  ANNOTATION_COLORS,
  ANNOTATION_COLOR_LIST,
  HIGHLIGHT_COLORS,
  HIGHLIGHT_COLOR_LIST,
  canonicalToDisplayPoint,
  canonicalToDisplayRect,
  displayToCanonicalPoint,
} from '../../utils/geometry';
import {
  Bookmark,
  Check,
  Copy,
  MessageSquare,
  MessageSquarePlus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';

export interface PendingSelection {
  text: string;
  rects: NormalizedRect[];
  /** Display-space anchor (0..1) for positioning the floating toolbar */
  anchorX: number;
  anchorY: number;
}

interface PDFPageOverlayProps {
  docKey: string;
  pageNumber: number;
  rotation: number;
  pageContainerRef: React.RefObject<HTMLDivElement | null>;
  highlights: HighlightItem[];
  annotations: AnnotationItem[];
  searchMatches: SearchMatch[];
  activeSearchMatchId: string | null;
  isBookmarked: boolean;
  pendingSelection: PendingSelection | null;
  onClearSelection: () => void;
  activeHighlightId: string | null;
  onSelectHighlight: (id: string | null) => void;
  activeAnnotationId: string | null;
  onSelectAnnotation: (id: string | null) => void;
}

export const PDFPageOverlay: React.FC<PDFPageOverlayProps> = ({
  docKey,
  pageNumber,
  rotation,
  pageContainerRef,
  highlights,
  annotations,
  searchMatches,
  activeSearchMatchId,
  isBookmarked,
  pendingSelection,
  onClearSelection,
  activeHighlightId,
  onSelectHighlight,
  activeAnnotationId,
  onSelectAnnotation,
}) => {
  const {
    activeHighlightColor,
    setActiveHighlightColor,
    addHighlight,
    updateHighlight,
    removeHighlight,
    updateAnnotation,
    removeAnnotation,
    focusedItemId,
    setFocusedItemId,
  } = useAppStore();

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [highlightNoteDraft, setHighlightNoteDraft] = useState('');
  const [annotationDraft, setAnnotationDraft] = useState('');
  const [draggingAnnId, setDraggingAnnId] = useState<string | null>(null);
  const [dragPreviewPos, setDragPreviewPos] = useState<{ x: number; y: number } | null>(null);
  const dragStartRef = useRef<{
    id: string;
    startClientX: number;
    startClientY: number;
    moved: boolean;
  } | null>(null);

  const activeHighlight = highlights.find((h) => h.id === activeHighlightId) || null;
  const activeAnnotation = annotations.find((a) => a.id === activeAnnotationId) || null;

  // Sync draft text when active highlight changes
  useEffect(() => {
    setHighlightNoteDraft(activeHighlight?.note || '');
  }, [activeHighlight?.id, activeHighlight?.note]);

  // Sync draft text when active annotation changes
  useEffect(() => {
    setAnnotationDraft(activeAnnotation?.content || '');
  }, [activeAnnotation?.id, activeAnnotation?.content]);

  const activeMatchElRef = useRef<HTMLDivElement | null>(null);

  // Scroll the active search match rect smoothly into view when it targets this page
  useEffect(() => {
    if (!activeSearchMatchId) return;
    if (!searchMatches.some((m) => m.id === activeSearchMatchId)) return;
    const raf = requestAnimationFrame(() => {
      activeMatchElRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
        inline: 'nearest',
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [activeSearchMatchId, searchMatches]);

  // Auto-open popover when focusedItemId targets an item on this page
  useEffect(() => {
    if (!focusedItemId) return;
    if (annotations.some((a) => a.id === focusedItemId)) {
      onSelectAnnotation(focusedItemId);
      onSelectHighlight(null);
    } else if (highlights.some((h) => h.id === focusedItemId)) {
      onSelectHighlight(focusedItemId);
      onSelectAnnotation(null);
      const timer = window.setTimeout(() => {
        setFocusedItemId(null);
      }, 2000);
      return () => window.clearTimeout(timer);
    }
  }, [focusedItemId, annotations, highlights, onSelectAnnotation, onSelectHighlight, setFocusedItemId]);

  // Handle Escape key to dismiss popovers
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (pendingSelection) onClearSelection();
        if (activeHighlightId) onSelectHighlight(null);
        if (activeAnnotationId) onSelectAnnotation(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingSelection, activeHighlightId, activeAnnotationId, onClearSelection, onSelectHighlight, onSelectAnnotation]);

  // Handle dragging annotation pins
  useEffect(() => {
    if (!draggingAnnId) return;

    const handlePointerMove = (e: PointerEvent) => {
      const container = pageContainerRef.current;
      if (!container || !dragStartRef.current) return;

      const dx = e.clientX - dragStartRef.current.startClientX;
      const dy = e.clientY - dragStartRef.current.startClientY;
      if (!dragStartRef.current.moved && Math.hypot(dx, dy) < 5) return;

      dragStartRef.current.moved = true;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const nx = Math.max(0.02, Math.min(0.98, (e.clientX - rect.left) / rect.width));
      const ny = Math.max(0.02, Math.min(0.98, (e.clientY - rect.top) / rect.height));
      setDragPreviewPos({ x: nx, y: ny });
    };

    const handlePointerUp = async () => {
      const dragInfo = dragStartRef.current;
      dragStartRef.current = null;
      const preview = dragPreviewPos;
      setDraggingAnnId(null);
      setDragPreviewPos(null);

      if (dragInfo && dragInfo.moved && preview) {
        const canonical = displayToCanonicalPoint(preview, rotation);
        await updateAnnotation(docKey, dragInfo.id, {
          x: canonical.x,
          y: canonical.y,
        });
      } else if (dragInfo && !dragInfo.moved) {
        // Simple click toggles the annotation popover
        onSelectHighlight(null);
        onSelectAnnotation(activeAnnotationId === dragInfo.id ? null : dragInfo.id);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };
  }, [
    draggingAnnId,
    dragPreviewPos,
    docKey,
    rotation,
    pageContainerRef,
    updateAnnotation,
    activeAnnotationId,
    onSelectAnnotation,
    onSelectHighlight,
  ]);

  const handleCreateHighlight = async (color: HighlightColor, openNoteAfter = false) => {
    if (!pendingSelection) return;
    setActiveHighlightColor(color);
    const created = await addHighlight({
      docKey,
      pageNumber,
      text: pendingSelection.text,
      color,
      rects: pendingSelection.rects,
    });
    onClearSelection();
    if (openNoteAfter) {
      onSelectAnnotation(null);
      onSelectHighlight(created.id);
    }
  };

  const handleCopyText = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch (err) {
      console.error('Failed to copy text:', err);
    }
  };

  const handleSaveHighlightNote = async () => {
    if (!activeHighlight) return;
    await updateHighlight(docKey, activeHighlight.id, { note: highlightNoteDraft });
  };

  const handleSaveAnnotation = async (closeAfter = false) => {
    if (!activeAnnotation) return;
    await updateAnnotation(docKey, activeAnnotation.id, { content: annotationDraft });
    if (closeAfter) {
      onSelectAnnotation(null);
    }
  };

  // Compute anchor position for active highlight popover
  const activeHighlightAnchor = (() => {
    if (!activeHighlight || activeHighlight.rects.length === 0) return null;
    const first = canonicalToDisplayRect(activeHighlight.rects[0], rotation);
    return {
      x: Math.max(0.15, Math.min(0.85, first.x + first.width / 2)),
      y: first.y + first.height,
      flipUp: first.y > 0.65,
    };
  })();

  // Compute anchor position for active annotation popover
  const activeAnnotationAnchor = (() => {
    if (!activeAnnotation) return null;
    const pt = canonicalToDisplayPoint({ x: activeAnnotation.x, y: activeAnnotation.y }, rotation);
    return {
      x: pt.x,
      y: pt.y,
      alignRight: pt.x > 0.62,
      flipUp: pt.y > 0.65,
    };
  })();

  return (
    <>
      {/* Bookmark Ribbon on Top-Right Corner of Bookmarked Pages */}
      {isBookmarked && (
        <div
          className="absolute top-0 right-4 z-30 pointer-events-none drop-shadow-md"
          title="Bookmarked page"
        >
          <div className="bg-amber-500 text-zinc-950 px-1.5 pt-1.5 pb-2 rounded-b-md flex items-center justify-center shadow-lg">
            <Bookmark className="w-3.5 h-3.5 fill-current" />
          </div>
        </div>
      )}

      {/* Highlight Visual Layer (multiply blend so PDF text remains crisp underneath) */}
      <div className="absolute inset-0 z-10 pointer-events-none overflow-hidden rounded">
        {highlights.map((hl) => {
          const palette = HIGHLIGHT_COLORS[hl.color] || HIGHLIGHT_COLORS.yellow;
          const isSelected = activeHighlightId === hl.id;
          const isFlashing = focusedItemId === hl.id;

          return (
            <React.Fragment key={hl.id}>
              {hl.rects.map((rect, idx) => {
                const display = canonicalToDisplayRect(rect, rotation);
                return (
                  <div
                    key={idx}
                    className={`absolute rounded-[2px] transition-shadow ${
                      isFlashing ? 'aero-highlight-flash' : ''
                    }`}
                    style={{
                      left: `${display.x * 100}%`,
                      top: `${display.y * 100}%`,
                      width: `${display.width * 100}%`,
                      height: `${display.height * 100}%`,
                      backgroundColor: palette.fill,
                      mixBlendMode: 'multiply',
                      outline: isSelected ? `1.5px solid ${palette.border}` : undefined,
                    }}
                  />
                );
              })}
            </React.Fragment>
          );
        })}

        {/* Search Match Highlights Layer */}
        {searchMatches.map((match) => {
          const isActive = match.id === activeSearchMatchId;
          return (
            <React.Fragment key={match.id}>
              {match.rects.map((rect, idx) => {
                const display = canonicalToDisplayRect(rect, rotation);
                return (
                  <div
                    key={idx}
                    ref={isActive && idx === 0 ? activeMatchElRef : undefined}
                    data-search-match-id={match.id}
                    className={`absolute rounded-[2px] transition-all ${
                      isActive ? 'aero-search-match-active' : ''
                    }`}
                    style={{
                      left: `${display.x * 100}%`,
                      top: `${display.y * 100}%`,
                      width: `${display.width * 100}%`,
                      height: `${display.height * 100}%`,
                      backgroundColor: isActive
                        ? 'rgba(249, 115, 22, 0.52)'
                        : 'rgba(250, 204, 21, 0.36)',
                      mixBlendMode: 'multiply',
                      outline: isActive
                        ? '2px solid rgba(234, 88, 12, 0.95)'
                        : '1px solid rgba(234, 179, 8, 0.45)',
                    }}
                  />
                );
              })}
            </React.Fragment>
          );
        })}
      </div>

      {/* Interactive Note Badges for Highlights that have an attached note */}
      <div className="absolute inset-0 z-30 pointer-events-none">
        {highlights
          .filter((hl) => hl.note && hl.note.trim().length > 0 && hl.rects.length > 0)
          .map((hl) => {
            const first = canonicalToDisplayRect(hl.rects[0], rotation);
            const palette = HIGHLIGHT_COLORS[hl.color] || HIGHLIGHT_COLORS.yellow;
            return (
              <button
                key={`note-badge-${hl.id}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectAnnotation(null);
                  onSelectHighlight(activeHighlightId === hl.id ? null : hl.id);
                }}
                title={hl.note}
                className="pointer-events-auto absolute -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full bg-zinc-900 border border-zinc-600 shadow-md flex items-center justify-center hover:scale-110 transition-transform"
                style={{
                  left: `${Math.min(0.98, first.x + first.width) * 100}%`,
                  top: `${Math.max(0.02, first.y) * 100}%`,
                  borderColor: palette.swatch,
                }}
              >
                <MessageSquare className="w-2.5 h-2.5 text-zinc-100" />
              </button>
            );
          })}
      </div>

      {/* Pinned Sticky Note Annotation Markers */}
      <div className="absolute inset-0 z-30 pointer-events-none">
        {annotations.map((ann) => {
          const isDraggingThis = draggingAnnId === ann.id && dragPreviewPos;
          const displayPt = isDraggingThis
            ? dragPreviewPos
            : canonicalToDisplayPoint({ x: ann.x, y: ann.y }, rotation);
          const palette = ANNOTATION_COLORS[ann.color] || ANNOTATION_COLORS.amber;
          const isActive = activeAnnotationId === ann.id;
          const isFocused = focusedItemId === ann.id;

          return (
            <button
              key={ann.id}
              type="button"
              onPointerDown={(e) => {
                e.stopPropagation();
                e.preventDefault();
                dragStartRef.current = {
                  id: ann.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  moved: false,
                };
                setDraggingAnnId(ann.id);
              }}
              onClick={(e) => {
                e.stopPropagation();
              }}
              title={ann.content?.trim() || 'Click to edit note (drag to move)'}
              className={`pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 w-6 h-6 rounded-full border-2 shadow-lg flex items-center justify-center transition-transform cursor-grab active:cursor-grabbing ${
                palette.pinBg
              } ${palette.pinBorder} ${
                isActive ? 'scale-115 ring-2 ring-white/90' : 'hover:scale-110'
              } ${isFocused ? 'aero-highlight-flash' : ''}`}
              style={{
                left: `${displayPt.x * 100}%`,
                top: `${displayPt.y * 100}%`,
              }}
            >
              <StickyNote className="w-3.5 h-3.5 text-zinc-950" />
            </button>
          );
        })}
      </div>

      {/* Floating Selection Popover (when text is selected in Select mode) */}
      {pendingSelection && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute z-40 -translate-x-1/2 bg-zinc-900/95 backdrop-blur-md border border-zinc-700/80 rounded-lg shadow-2xl px-2 py-1.5 flex items-center gap-1.5 select-none"
          style={{
            left: `${Math.max(0.18, Math.min(0.82, pendingSelection.anchorX)) * 100}%`,
            top:
              pendingSelection.anchorY > 0.14
                ? `calc(${pendingSelection.anchorY * 100}% - 44px)`
                : `calc(${pendingSelection.anchorY * 100}% + 26px)`,
          }}
        >
          <div className="flex items-center gap-1 pr-1.5 border-r border-zinc-700/80">
            {HIGHLIGHT_COLOR_LIST.map((color) => {
              const cfg = HIGHLIGHT_COLORS[color];
              return (
                <button
                  key={color}
                  type="button"
                  onClick={() => handleCreateHighlight(color, false)}
                  title={`Highlight ${cfg.label}`}
                  className="w-4 h-4 rounded-full border border-black/30 hover:scale-125 transition-transform focus:outline-none"
                  style={{ backgroundColor: cfg.swatch }}
                />
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => handleCreateHighlight(activeHighlightColor, true)}
            title="Highlight and add note"
            className="flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            <MessageSquarePlus className="w-3.5 h-3.5 text-indigo-400" />
            <span>Note</span>
          </button>

          <button
            type="button"
            onClick={() => {
              handleCopyText(pendingSelection.text, 'selection');
              onClearSelection();
            }}
            title="Copy selected text"
            className="p-1 rounded text-zinc-300 hover:text-white hover:bg-zinc-800 transition-colors"
          >
            <Copy className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onClearSelection}
            title="Dismiss"
            className="p-1 rounded text-zinc-500 hover:text-zinc-200 hover:bg-zinc-800 transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Active Highlight Editor Popover */}
      {activeHighlight && activeHighlightAnchor && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className="absolute z-40 -translate-x-1/2 w-64 bg-zinc-900/95 backdrop-blur-md border border-zinc-700 rounded-xl shadow-2xl p-3 text-zinc-100 select-none"
          style={{
            left: `${activeHighlightAnchor.x * 100}%`,
            top: activeHighlightAnchor.flipUp
              ? `calc(${activeHighlightAnchor.y * 100}% - 190px)`
              : `calc(${activeHighlightAnchor.y * 100}% + 10px)`,
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_COLOR_LIST.map((color) => {
                const cfg = HIGHLIGHT_COLORS[color];
                const selected = activeHighlight.color === color;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => updateHighlight(docKey, activeHighlight.id, { color })}
                    title={cfg.label}
                    className={`w-4 h-4 rounded-full transition-transform ${
                      selected ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100 hover:scale-110'
                    }`}
                    style={{ backgroundColor: cfg.swatch }}
                  />
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => handleCopyText(activeHighlight.text, activeHighlight.id)}
                title="Copy highlighted text"
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
              >
                {copiedId === activeHighlight.id ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await removeHighlight(docKey, activeHighlight.id);
                  onSelectHighlight(null);
                }}
                title="Delete highlight"
                className="p-1 rounded text-zinc-400 hover:text-rose-400 hover:bg-zinc-800 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onSelectHighlight(null)}
                title="Close"
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <p className="text-[11px] text-zinc-400 italic line-clamp-2 mb-2 border-l-2 border-zinc-700 pl-2 select-text">
            “{activeHighlight.text}”
          </p>

          <textarea
            value={highlightNoteDraft}
            onChange={(e) => setHighlightNoteDraft(e.target.value)}
            onBlur={handleSaveHighlightNote}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                handleSaveHighlightNote();
                onSelectHighlight(null);
              }
            }}
            placeholder="Add a note to this highlight..."
            rows={2}
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-indigo-500 resize-none select-text"
          />
          <div className="flex items-center justify-between mt-1.5">
            <span className="text-[10px] text-zinc-500">Ctrl+Enter to save</span>
            <button
              type="button"
              onClick={async () => {
                await handleSaveHighlightNote();
                onSelectHighlight(null);
              }}
              className="px-2 py-0.5 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium text-white transition-colors"
            >
              Done
            </button>
          </div>
        </div>
      )}

      {/* Active Annotation Sticky Note Popover */}
      {activeAnnotation && activeAnnotationAnchor && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          className={`absolute z-40 w-64 bg-zinc-900/95 backdrop-blur-md border rounded-xl shadow-2xl p-3 text-zinc-100 select-none ${
            (ANNOTATION_COLORS[activeAnnotation.color] || ANNOTATION_COLORS.amber).cardBorder
          }`}
          style={{
            left: activeAnnotationAnchor.alignRight
              ? `calc(${activeAnnotationAnchor.x * 100}% - 268px)`
              : `calc(${activeAnnotationAnchor.x * 100}% + 16px)`,
            top: activeAnnotationAnchor.flipUp
              ? `calc(${activeAnnotationAnchor.y * 100}% - 172px)`
              : `calc(${activeAnnotationAnchor.y * 100}% - 12px)`,
          }}
        >
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              {ANNOTATION_COLOR_LIST.map((color: AnnotationColor) => {
                const cfg = ANNOTATION_COLORS[color];
                const selected = activeAnnotation.color === color;
                return (
                  <button
                    key={color}
                    type="button"
                    onClick={() => updateAnnotation(docKey, activeAnnotation.id, { color })}
                    title={cfg.label}
                    className={`w-3.5 h-3.5 rounded-full transition-transform ${
                      selected ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100 hover:scale-110'
                    }`}
                    style={{ backgroundColor: cfg.swatch }}
                  />
                );
              })}
              <span className="text-[10px] font-mono text-zinc-500 ml-1">p.{pageNumber}</span>
            </div>

            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={async () => {
                  await removeAnnotation(docKey, activeAnnotation.id);
                  onSelectAnnotation(null);
                }}
                title="Delete annotation"
                className="p-1 rounded text-zinc-400 hover:text-rose-400 hover:bg-zinc-800 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => handleSaveAnnotation(true)}
                title="Close"
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <textarea
            value={annotationDraft}
            onChange={(e) => setAnnotationDraft(e.target.value)}
            onBlur={() => handleSaveAnnotation(false)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                handleSaveAnnotation(true);
              }
            }}
            autoFocus
            placeholder="Write an annotation note..."
            rows={4}
            className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-indigo-500 resize-none select-text leading-relaxed"
          />

          <div className="flex items-center justify-between mt-2">
            <span className="text-[10px] text-zinc-500">Drag pin to move</span>
            <button
              type="button"
              onClick={() => handleSaveAnnotation(true)}
              className="px-2.5 py-1 rounded bg-indigo-600 hover:bg-indigo-500 text-[11px] font-medium text-white transition-colors"
            >
              Save
            </button>
          </div>
        </div>
      )}
    </>
  );
};
