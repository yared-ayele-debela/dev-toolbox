import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { pdfService, RenderTaskHandle } from '../../services/pdfService';
import { useAppStore } from '../../store/useAppStore';
import {
  canonicalToDisplayRect,
  displayToCanonicalPoint,
  extractNormalizedRectsFromRange,
} from '../../utils/geometry';
import { PDFPageOverlay, PendingSelection } from './PDFPageOverlay';

const EMPTY_LIST: never[] = [];

interface PDFPageCanvasProps {
  doc: pdfjsLib.PDFDocumentProxy;
  tabId: string;
  docKey: string;
  pageNumber: number;
  scale: number;
  rotation: number;
  expectedWidth: number;
  expectedHeight: number;
  isVisible?: boolean; // From virtualization observer
  onVisibleChange?: (isVisible: boolean) => void;
  className?: string;
}

export const PDFPageCanvas: React.FC<PDFPageCanvasProps> = ({
  doc,
  tabId,
  docKey,
  pageNumber,
  scale,
  rotation,
  expectedWidth,
  expectedHeight,
  isVisible = true,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const activeTaskRef = useRef<RenderTaskHandle | null>(null);
  const activeTextTaskRef = useRef<RenderTaskHandle | null>(null);

  const [isRendered, setIsRendered] = useState(false);
  const [isRendering, setIsRendering] = useState(false);
  const [pendingSelection, setPendingSelection] = useState<PendingSelection | null>(null);
  const [activeHighlightId, setActiveHighlightId] = useState<string | null>(null);
  const [activeAnnotationId, setActiveAnnotationId] = useState<string | null>(null);

  const pdfToolMode = useAppStore((s) => s.pdfToolMode);
  const activeHighlightColor = useAppStore((s) => s.activeHighlightColor);
  const activeAnnotationColor = useAppStore((s) => s.activeAnnotationColor);
  const addHighlight = useAppStore((s) => s.addHighlight);
  const addAnnotation = useAppStore((s) => s.addAnnotation);

  const docHighlights = useAppStore((s) => s.highlightsByDoc[docKey] ?? EMPTY_LIST);
  const docAnnotations = useAppStore((s) => s.annotationsByDoc[docKey] ?? EMPTY_LIST);
  const docBookmarks = useAppStore((s) => s.bookmarksByDoc[docKey] ?? EMPTY_LIST);
  const tabSearch = useAppStore((s) => s.searchByTab[tabId]);

  const pageHighlights = useMemo(
    () => docHighlights.filter((h) => h.pageNumber === pageNumber),
    [docHighlights, pageNumber]
  );

  const pageAnnotations = useMemo(
    () => docAnnotations.filter((a) => a.pageNumber === pageNumber),
    [docAnnotations, pageNumber]
  );

  const pageSearchMatches = useMemo(() => {
    if (!tabSearch || !tabSearch.isOpen || tabSearch.matches.length === 0) return EMPTY_LIST;
    return tabSearch.matches.filter((m) => m.pageNumber === pageNumber);
  }, [tabSearch, pageNumber]);

  const activeSearchMatchId = useMemo(() => {
    if (!tabSearch || !tabSearch.isOpen || tabSearch.activeMatchIndex < 0) return null;
    const active = tabSearch.matches[tabSearch.activeMatchIndex];
    return active && active.pageNumber === pageNumber ? active.id : null;
  }, [tabSearch, pageNumber]);

  const isBookmarked = useMemo(
    () => docBookmarks.some((b) => b.pageNumber === pageNumber),
    [docBookmarks, pageNumber]
  );

  // Render canvas & text layer when page is visible
  useEffect(() => {
    if (!isVisible) {
      if (activeTaskRef.current) {
        activeTaskRef.current.cancel();
        activeTaskRef.current = null;
      }
      if (activeTextTaskRef.current) {
        activeTextTaskRef.current.cancel();
        activeTextTaskRef.current = null;
      }
      setIsRendered(false);
      setIsRendering(false);
      return;
    }

    const canvas = canvasRef.current;
    if (!canvas) return;

    if (activeTaskRef.current) {
      activeTaskRef.current.cancel();
      activeTaskRef.current = null;
    }

    setIsRendering(true);

    const task = pdfService.renderPage({
      doc,
      pageNumber,
      scale,
      rotation,
      canvas,
    });
    activeTaskRef.current = task;

    task.promise
      .then(() => {
        setIsRendered(true);
        setIsRendering(false);
      })
      .catch(() => {
        setIsRendering(false);
      });

    // Render selectable text layer aligned with canvas
    const textContainer = textLayerRef.current;
    if (textContainer) {
      if (activeTextTaskRef.current) {
        activeTextTaskRef.current.cancel();
        activeTextTaskRef.current = null;
      }
      const textTask = pdfService.renderTextLayer({
        doc,
        pageNumber,
        scale,
        rotation,
        container: textContainer,
      });
      activeTextTaskRef.current = textTask;
    }

    return () => {
      if (activeTaskRef.current) {
        activeTaskRef.current.cancel();
        activeTaskRef.current = null;
      }
      if (activeTextTaskRef.current) {
        activeTextTaskRef.current.cancel();
        activeTextTaskRef.current = null;
      }
    };
  }, [doc, pageNumber, scale, rotation, isVisible]);

  // Clear pending selection if tool mode changes
  useEffect(() => {
    setPendingSelection(null);
  }, [pdfToolMode]);

  const clearSelection = useCallback(() => {
    setPendingSelection(null);
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed) {
      sel.removeAllRanges();
    }
  }, []);

  const handleMouseUp = async () => {
    if (pdfToolMode === 'annotate') return;
    const container = containerRef.current;
    const textLayer = textLayerRef.current;
    if (!container || !textLayer) return;

    const selection = window.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
      return;
    }

    const selectedText = selection.toString().trim();
    if (!selectedText) return;

    const range = selection.getRangeAt(0);
    // Ensure selection originates inside this page's text layer
    if (!textLayer.contains(range.commonAncestorContainer)) {
      return;
    }

    const rects = extractNormalizedRectsFromRange(range, container, rotation);
    if (rects.length === 0) return;

    if (pdfToolMode === 'highlight') {
      // One-step highlight in active Highlighter mode
      await addHighlight({
        docKey,
        pageNumber,
        text: selectedText,
        color: activeHighlightColor,
        rects,
      });
      selection.removeAllRanges();
      setPendingSelection(null);
      return;
    }

    // Compute display anchor at top-center of selection bounding box
    const rangeRect = range.getBoundingClientRect();
    const pageRect = container.getBoundingClientRect();
    const anchorX = (rangeRect.left + rangeRect.width / 2 - pageRect.left) / pageRect.width;
    const anchorY = (rangeRect.top - pageRect.top) / pageRect.height;

    setActiveHighlightId(null);
    setActiveAnnotationId(null);
    setPendingSelection({
      text: selectedText,
      rects,
      anchorX,
      anchorY,
    });
  };

  const handlePageClick = async (e: React.MouseEvent<HTMLDivElement>) => {
    const container = containerRef.current;
    if (!container) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const displayX = (e.clientX - rect.left) / rect.width;
    const displayY = (e.clientY - rect.top) / rect.height;

    // Annotate mode: drop a new sticky note pin at click location
    if (pdfToolMode === 'annotate') {
      e.stopPropagation();
      const canonical = displayToCanonicalPoint(
        {
          x: Math.max(0.03, Math.min(0.97, displayX)),
          y: Math.max(0.03, Math.min(0.97, displayY)),
        },
        rotation
      );
      const created = await addAnnotation({
        docKey,
        pageNumber,
        x: canonical.x,
        y: canonical.y,
        content: '',
        color: activeAnnotationColor,
      });
      setActiveHighlightId(null);
      setPendingSelection(null);
      setActiveAnnotationId(created.id);
      return;
    }

    // If user just finished dragging a text selection, don't dismiss or treat as point click
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim().length > 0) {
      return;
    }

    // Clear pending selection popover if clicking outside
    if (pendingSelection) {
      setPendingSelection(null);
    }

    // Check if the click landed inside an existing highlight rect
    const hitHighlight = pageHighlights.find((hl) =>
      hl.rects.some((r) => {
        const d = canonicalToDisplayRect(r, rotation);
        return (
          displayX >= d.x &&
          displayX <= d.x + d.width &&
          displayY >= d.y &&
          displayY <= d.y + d.height
        );
      })
    );

    if (hitHighlight) {
      setActiveAnnotationId(null);
      setActiveHighlightId(activeHighlightId === hitHighlight.id ? null : hitHighlight.id);
      return;
    }

    // Clicking empty page space closes open popovers
    if (activeHighlightId) setActiveHighlightId(null);
    if (activeAnnotationId) setActiveAnnotationId(null);
  };

  // If rotation is 90 or 270, width and height swap
  const isTransposed = (rotation / 90) % 2 !== 0;
  const displayWidth = isTransposed ? expectedHeight * scale : expectedWidth * scale;
  const displayHeight = isTransposed ? expectedWidth * scale : expectedHeight * scale;

  return (
    <div
      ref={containerRef}
      data-page-number={pageNumber}
      onMouseUp={handleMouseUp}
      onClick={handlePageClick}
      className={`relative bg-white rounded shadow-md overflow-visible transition-shadow ${
        pdfToolMode === 'annotate'
          ? 'cursor-crosshair select-none'
          : pdfToolMode === 'highlight'
            ? 'cursor-text select-text'
            : 'select-text'
      } ${className}`}
      style={{
        width: `${Math.floor(displayWidth)}px`,
        height: `${Math.floor(displayHeight)}px`,
        minWidth: `${Math.floor(displayWidth)}px`,
        minHeight: `${Math.floor(displayHeight)}px`,
      }}
    >
      {/* Clipped Canvas + Placeholder Layer */}
      <div className="absolute inset-0 rounded overflow-hidden">
        {isVisible ? (
          <canvas
            ref={canvasRef}
            className="absolute inset-0 block w-full h-full z-0"
          />
        ) : (
          /* Virtualized placeholder while out of viewport */
          <div className="absolute inset-0 flex flex-col items-center justify-center bg-zinc-100 text-zinc-400">
            <span className="text-xs font-medium font-mono uppercase tracking-wider">
              Page {pageNumber}
            </span>
          </div>
        )}
      </div>

      {/* Selectable PDF.js Text Layer */}
      {isVisible && (
        <div
          ref={textLayerRef}
          className={`pdf-text-layer z-20 rounded ${
            pdfToolMode === 'annotate' ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        />
      )}

      {/* Highlights, Search Matches, Sticky Note Pins, Bookmark Ribbon & Interactive Popovers */}
      {isVisible && (
        <PDFPageOverlay
          docKey={docKey}
          pageNumber={pageNumber}
          rotation={rotation}
          pageContainerRef={containerRef}
          highlights={pageHighlights}
          annotations={pageAnnotations}
          searchMatches={pageSearchMatches}
          activeSearchMatchId={activeSearchMatchId}
          isBookmarked={isBookmarked}
          pendingSelection={pendingSelection}
          onClearSelection={clearSelection}
          activeHighlightId={activeHighlightId}
          onSelectHighlight={setActiveHighlightId}
          activeAnnotationId={activeAnnotationId}
          onSelectAnnotation={setActiveAnnotationId}
        />
      )}

      {/* Subtle page indicator floating at bottom-right of page */}
      <div className="absolute bottom-2 right-2 z-20 px-1.5 py-0.5 rounded bg-zinc-900/60 text-white text-[10px] font-mono pointer-events-none opacity-0 hover:opacity-100 transition-opacity">
        {pageNumber}
      </div>

      {isRendering && !isRendered && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-white/40 pointer-events-none rounded">
          <div className="w-5 h-5 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
        </div>
      )}
    </div>
  );
};
