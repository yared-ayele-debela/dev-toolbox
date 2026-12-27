import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { NormalizedRect, OutlineItem, PageDimension, SearchMatch } from '../types';

// Configure pdfjs worker
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface RenderPageOptions {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  canvas: HTMLCanvasElement;
}

export interface RenderTextLayerOptions {
  doc: pdfjsLib.PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  rotation: number;
  container: HTMLDivElement;
}

export interface RenderTaskHandle {
  promise: Promise<void>;
  cancel: () => void;
}

export interface SearchDocumentOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
  maxMatches?: number;
}

interface CachedTextSpan {
  startOffset: number;
  endOffset: number;
  str: string;
  tx: number[];
  width: number;
  height: number;
}

interface CachedPageText {
  fullText: string;
  spans: CachedTextSpan[];
  viewportWidth: number;
  viewportHeight: number;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

function mergeNormalizedLineRects(rects: NormalizedRect[]): NormalizedRect[] {
  if (rects.length <= 1) return rects;
  const sorted = [...rects].sort((a, b) =>
    Math.abs(a.y - b.y) < 0.008 ? a.x - b.x : a.y - b.y
  );
  const merged: NormalizedRect[] = [];
  for (const r of sorted) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const prevBottom = prev.y + prev.height;
      const curBottom = r.y + r.height;
      const vOverlap = Math.min(prevBottom, curBottom) - Math.max(prev.y, r.y);
      const minH = Math.min(prev.height, r.height);
      const sameLine = minH > 0 && vOverlap / minH > 0.45;
      const hClose = r.x <= prev.x + prev.width + 0.015 && r.x + r.width >= prev.x - 0.005;
      if (sameLine && hClose) {
        const left = Math.min(prev.x, r.x);
        const top = Math.min(prev.y, r.y);
        const right = Math.max(prev.x + prev.width, r.x + r.width);
        const bottom = Math.max(prevBottom, curBottom);
        prev.x = left;
        prev.y = top;
        prev.width = right - left;
        prev.height = bottom - top;
        continue;
      }
    }
    merged.push({ ...r });
  }
  return merged;
}

function computeSpanSubRect(
  span: CachedTextSpan,
  localStart: number,
  localEnd: number,
  viewportWidth: number,
  viewportHeight: number
): NormalizedRect | null {
  const len = span.str.length;
  if (len === 0 || localEnd <= localStart || viewportWidth <= 0 || viewportHeight <= 0) {
    return null;
  }

  const startFrac = localStart / len;
  const endFrac = localEnd / len;
  const angle = Math.atan2(span.tx[1], span.tx[0]);
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const w = Math.max(span.width, span.height * 0.4 * len);
  const x0 = span.tx[4] + cos * w * startFrac;
  const y0 = span.tx[5] + sin * w * startFrac;
  const x1 = span.tx[4] + cos * w * endFrac;
  const y1 = span.tx[5] + sin * w * endFrac;

  // Ascender vector in viewport space (y grows downward) is (sin, -cos)
  const asc = span.height * 0.92;
  const desc = span.height * 0.22;

  const cornersX = [
    x0 + sin * asc,
    x1 + sin * asc,
    x0 - sin * desc,
    x1 - sin * desc,
  ];
  const cornersY = [
    y0 - cos * asc,
    y1 - cos * asc,
    y0 + cos * desc,
    y1 + cos * desc,
  ];

  const minX = clamp01(Math.min(...cornersX) / viewportWidth);
  const maxX = clamp01(Math.max(...cornersX) / viewportWidth);
  const minY = clamp01(Math.min(...cornersY) / viewportHeight);
  const maxY = clamp01(Math.max(...cornersY) / viewportHeight);

  const rectWidth = maxX - minX;
  const rectHeight = maxY - minY;
  if (rectWidth <= 0.0005 || rectHeight <= 0.0005) return null;

  return {
    x: minX,
    y: minY,
    width: rectWidth,
    height: rectHeight,
  };
}

class PDFService {
  private documentCache = new Map<string, pdfjsLib.PDFDocumentProxy>();
  private pageTextCache = new Map<string, Map<number, CachedPageText>>();
  private thumbnailCache = new Map<string, string>();
  private readonly MAX_THUMBNAIL_CACHE = 180;

  /**
   * Loads a PDF Document from raw bytes.
   */
  async loadDocument(id: string, data: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy> {
    if (this.documentCache.has(id)) {
      return this.documentCache.get(id)!;
    }

    // Pass data as a slice to prevent detached buffer issues
    const loadingTask = pdfjsLib.getDocument({
      data: data.slice(0),
      cMapUrl: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@6.3.289/cmaps/',
      cMapPacked: true,
    });

    const doc = await loadingTask.promise;
    this.documentCache.set(id, doc);
    return doc;
  }

  getDocument(id: string): pdfjsLib.PDFDocumentProxy | undefined {
    return this.documentCache.get(id);
  }

  unloadDocument(id: string): void {
    const doc = this.documentCache.get(id);
    if (doc) {
      if (typeof (doc as any).destroy === 'function') {
        (doc as any).destroy();
      } else if (typeof (doc as any).cleanup === 'function') {
        (doc as any).cleanup();
      }
      this.documentCache.delete(id);
    }
    this.pageTextCache.delete(id);
    // Clear cached thumbnails belonging to this document
    const prefix = `${id}:`;
    for (const key of this.thumbnailCache.keys()) {
      if (key.startsWith(prefix)) {
        this.thumbnailCache.delete(key);
      }
    }
  }

  /**
   * Quickly extracts the default dimensions of all pages in the document.
   * This allows the virtualizer to immediately calculate the full scrollable height.
   */
  async extractPageDimensions(doc: pdfjsLib.PDFDocumentProxy): Promise<PageDimension[]> {
    const totalPages = doc.numPages;
    const dimensions: PageDimension[] = [];

    for (let i = 1; i <= totalPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1.0 });
      dimensions.push({
        pageNumber: i,
        width: viewport.width,
        height: viewport.height,
      });
    }

    return dimensions;
  }

  /**
   * Extracts the embedded PDF document outline (table of contents) and resolves page numbers.
   */
  async extractOutline(doc: pdfjsLib.PDFDocumentProxy): Promise<OutlineItem[]> {
    try {
      const rawOutline = await doc.getOutline();
      if (!rawOutline || rawOutline.length === 0) return [];

      let counter = 0;

      const resolveDestinationPage = async (
        dest: string | any[] | null | undefined
      ): Promise<number | null> => {
        if (!dest) return null;
        try {
          const explicitDest =
            typeof dest === 'string' ? await doc.getDestination(dest) : dest;
          if (!Array.isArray(explicitDest) || explicitDest.length === 0) return null;
          const pageRef = explicitDest[0];
          if (typeof pageRef === 'number') {
            return pageRef + 1;
          }
          if (pageRef && typeof pageRef === 'object') {
            const pageIndex = await doc.getPageIndex(pageRef);
            return pageIndex + 1;
          }
        } catch {
          return null;
        }
        return null;
      };

      const mapNodes = async (nodes: any[]): Promise<OutlineItem[]> => {
        const result: OutlineItem[] = [];
        for (const node of nodes) {
          const id = `outline_${++counter}`;
          const pageNumber = await resolveDestinationPage(node.dest);
          const children =
            Array.isArray(node.items) && node.items.length > 0
              ? await mapNodes(node.items)
              : [];
          result.push({
            id,
            title: String(node.title || 'Untitled').trim() || 'Untitled',
            pageNumber,
            bold: Boolean(node.bold),
            italic: Boolean(node.italic),
            children,
          });
        }
        return result;
      };

      return await mapNodes(rawOutline);
    } catch (err) {
      console.warn('Failed to extract PDF outline:', err);
      return [];
    }
  }

  /**
   * Renders the selectable PDF.js TextLayer aligned with the rendered canvas.
   */
  renderTextLayer({
    doc,
    pageNumber,
    scale,
    rotation,
    container,
  }: RenderTextLayerOptions): RenderTaskHandle {
    let textLayer: pdfjsLib.TextLayer | null = null;
    let isCancelled = false;

    const promise = (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (isCancelled) return;

        const totalRotation = (page.rotate + rotation) % 360;
        const viewport = page.getViewport({ scale, rotation: totalRotation });
        const textContent = await page.getTextContent();
        if (isCancelled) return;

        container.innerHTML = '';
        container.style.setProperty('--total-scale-factor', String(viewport.scale));
        container.style.setProperty('--scale-round-x', '1px');
        container.style.setProperty('--scale-round-y', '1px');
        pdfjsLib.setLayerDimensions(container, viewport);

        textLayer = new pdfjsLib.TextLayer({
          textContentSource: textContent,
          container,
          viewport,
        });

        await textLayer.render();
      } catch (err: any) {
        if (
          err?.name !== 'AbortException' &&
          err?.name !== 'RenderingCancelledException'
        ) {
          console.error(`Error rendering text layer for page ${pageNumber}:`, err);
        }
      }
    })();

    return {
      promise,
      cancel: () => {
        isCancelled = true;
        if (textLayer) {
          try {
            textLayer.cancel();
          } catch {
            // Ignore cancel errors
          }
          textLayer = null;
        }
      },
    };
  }

  /**
   * Renders a single PDF page onto an HTML Canvas with high-DPI scaling and cancellation.
   */
  renderPage({ doc, pageNumber, scale, rotation, canvas }: RenderPageOptions): RenderTaskHandle {
    let activeRenderTask: pdfjsLib.RenderTask | null = null;
    let isCancelled = false;

    const promise = (async () => {
      try {
        const page = await doc.getPage(pageNumber);
        if (isCancelled) return;

        // Apply total rotation: page native rotation + user rotation
        const totalRotation = (page.rotate + rotation) % 360;
        const viewport = page.getViewport({ scale, rotation: totalRotation });

        const dpr = window.devicePixelRatio || 1;
        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return;

        // Set display dimensions in CSS pixels
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        // Set actual canvas drawing buffer dimensions for high DPI
        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);

        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.scale(dpr, dpr);

        // Fill background white
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, viewport.width, viewport.height);

        const renderContext = {
          canvasContext: ctx,
          canvas: canvas,
          viewport: viewport,
        };

        activeRenderTask = page.render(renderContext as any);
        await activeRenderTask.promise;
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error(`Error rendering page ${pageNumber}:`, err);
        }
      }
    })();

    return {
      promise,
      cancel: () => {
        isCancelled = true;
        if (activeRenderTask) {
          try {
            activeRenderTask.cancel();
          } catch {
            // Ignore cancel errors
          }
        }
      },
    };
  }

  /**
   * Returns a cached data URL thumbnail if already rendered for this doc/page/rotation/width.
   */
  getCachedThumbnail(docId: string, pageNumber: number, rotation: number, targetWidth: number): string | undefined {
    const key = `${docId}:${pageNumber}:${rotation}:${targetWidth}`;
    const existing = this.thumbnailCache.get(key);
    if (existing) {
      // Refresh LRU order
      this.thumbnailCache.delete(key);
      this.thumbnailCache.set(key, existing);
    }
    return existing;
  }

  /**
   * Renders a compact, cancellable thumbnail data URL for a PDF page and caches it in an LRU map.
   */
  renderThumbnail(options: {
    docId: string;
    doc: pdfjsLib.PDFDocumentProxy;
    pageNumber: number;
    rotation: number;
    targetWidth: number;
  }): { promise: Promise<string | null>; cancel: () => void } {
    const { docId, doc, pageNumber, rotation, targetWidth } = options;
    const cacheKey = `${docId}:${pageNumber}:${rotation}:${targetWidth}`;
    const cached = this.getCachedThumbnail(docId, pageNumber, rotation, targetWidth);
    if (cached) {
      return {
        promise: Promise.resolve(cached),
        cancel: () => {},
      };
    }

    let activeRenderTask: pdfjsLib.RenderTask | null = null;
    let isCancelled = false;

    const promise = (async (): Promise<string | null> => {
      try {
        const page = await doc.getPage(pageNumber);
        if (isCancelled) return null;

        const totalRotation = (page.rotate + rotation) % 360;
        const baseViewport = page.getViewport({ scale: 1.0, rotation: totalRotation });
        const scale = Math.max(0.1, targetWidth / Math.max(1, baseViewport.width));
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const viewport = page.getViewport({ scale: scale * dpr, rotation: totalRotation });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        const ctx = canvas.getContext('2d', { alpha: false });
        if (!ctx) return null;

        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        activeRenderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
        } as any);

        await activeRenderTask.promise;
        if (isCancelled) return null;

        const dataUrl = canvas.toDataURL('image/webp', 0.82);

        // LRU cache insertion
        if (this.thumbnailCache.size >= this.MAX_THUMBNAIL_CACHE) {
          const oldestKey = this.thumbnailCache.keys().next().value;
          if (oldestKey) this.thumbnailCache.delete(oldestKey);
        }
        this.thumbnailCache.set(cacheKey, dataUrl);

        return dataUrl;
      } catch (err: any) {
        if (err?.name !== 'RenderingCancelledException') {
          console.error(`Error rendering thumbnail for page ${pageNumber}:`, err);
        }
        return null;
      }
    })();

    return {
      promise,
      cancel: () => {
        isCancelled = true;
        if (activeRenderTask) {
          try {
            activeRenderTask.cancel();
          } catch {
            // Ignore cancel errors
          }
        }
      },
    };
  }

  /**
   * Extracts and caches page text + canonical span transforms for fast repeated full-text search.
   */
  private async getPageTextIndex(
    docId: string,
    doc: pdfjsLib.PDFDocumentProxy,
    pageNumber: number
  ): Promise<CachedPageText> {
    let docMap = this.pageTextCache.get(docId);
    if (!docMap) {
      docMap = new Map();
      this.pageTextCache.set(docId, docMap);
    }

    const existing = docMap.get(pageNumber);
    if (existing) return existing;

    const page = await doc.getPage(pageNumber);
    const viewport = page.getViewport({ scale: 1.0 });
    const textContent = await page.getTextContent();

    let fullText = '';
    const spans: CachedTextSpan[] = [];
    let prevSpan: CachedTextSpan | null = null;
    let prevHadEOL = false;

    for (const rawItem of textContent.items as any[]) {
      if (!rawItem || typeof rawItem.str !== 'string') continue;
      const str: string = rawItem.str;
      if (str.length === 0) {
        if (rawItem.hasEOL) prevHadEOL = true;
        continue;
      }

      const tx = pdfjsLib.Util.transform(viewport.transform, rawItem.transform);
      const height = Math.hypot(tx[2], tx[3]) || Number(rawItem.height) || 12;
      const width = Number(rawItem.width) || 0;

      // Insert space between spans when separated by line break or noticeable gap
      if (prevSpan && fullText.length > 0) {
        const endsWithWs = /\s$/.test(fullText);
        const startsWithWs = /^\s/.test(str);
        if (!endsWithWs && !startsWithWs) {
          const dx = tx[4] - (prevSpan.tx[4] + prevSpan.width);
          const dy = Math.abs(tx[5] - prevSpan.tx[5]);
          const avgH = (height + prevSpan.height) / 2;
          if (prevHadEOL || dy > avgH * 0.5 || dx > avgH * 0.22) {
            fullText += ' ';
          }
        }
      }

      const startOffset = fullText.length;
      fullText += str;
      const endOffset = fullText.length;

      const span: CachedTextSpan = {
        startOffset,
        endOffset,
        str,
        tx,
        width,
        height,
      };
      spans.push(span);
      prevSpan = span;
      prevHadEOL = Boolean(rawItem.hasEOL);
    }

    const cached: CachedPageText = {
      fullText,
      spans,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
    };
    docMap.set(pageNumber, cached);
    return cached;
  }

  /**
   * Full-text search across all pages of a PDF with canonical match bounding rects and snippets.
   */
  async searchDocument(
    docId: string,
    doc: pdfjsLib.PDFDocumentProxy,
    query: string,
    options: SearchDocumentOptions = {}
  ): Promise<SearchMatch[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];

    const {
      caseSensitive = false,
      wholeWord = false,
      signal,
      onProgress,
      maxMatches = 1000,
    } = options;

    const escaped = escapeRegExp(trimmed);
    const pattern = wholeWord ? `\\b${escaped}\\b` : escaped;
    const flags = caseSensitive ? 'g' : 'gi';
    const regex = new RegExp(pattern, flags);

    const totalPages = doc.numPages;
    const matches: SearchMatch[] = [];

    for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
      if (signal?.aborted) return [];

      const pageIndex = await this.getPageTextIndex(docId, doc, pageNum);
      if (signal?.aborted) return [];

      regex.lastIndex = 0;
      let matchOnPage = 0;
      let m: RegExpExecArray | null;

      while ((m = regex.exec(pageIndex.fullText)) !== null) {
        const matchedText = m[0];
        if (!matchedText) {
          regex.lastIndex++;
          continue;
        }

        const matchStart = m.index;
        const matchEnd = matchStart + matchedText.length;

        // Collect overlapping spans and compute normalized canonical rects
        const rawRects: NormalizedRect[] = [];
        for (const span of pageIndex.spans) {
          if (span.endOffset <= matchStart) continue;
          if (span.startOffset >= matchEnd) break;

          const localStart = Math.max(0, matchStart - span.startOffset);
          const localEnd = Math.min(span.str.length, matchEnd - span.startOffset);
          const r = computeSpanSubRect(
            span,
            localStart,
            localEnd,
            pageIndex.viewportWidth,
            pageIndex.viewportHeight
          );
          if (r) rawRects.push(r);
        }

        const rects = mergeNormalizedLineRects(rawRects);

        // Extract clean context snippet
        const snippetRadiusBefore = 32;
        const snippetRadiusAfter = 48;
        const rawStart = Math.max(0, matchStart - snippetRadiusBefore);
        const rawEnd = Math.min(pageIndex.fullText.length, matchEnd + snippetRadiusAfter);
        const prefixEllipsis = rawStart > 0 ? '…' : '';
        const suffixEllipsis = rawEnd < pageIndex.fullText.length ? '…' : '';
        const slice = pageIndex.fullText.slice(rawStart, rawEnd).replace(/\s+/g, ' ');

        // Re-locate match offset inside normalized snippet slice safely
        const rawPrefix = pageIndex.fullText.slice(rawStart, matchStart).replace(/\s+/g, ' ');
        const normalizedMatch = matchedText.replace(/\s+/g, ' ');
        const snippet = `${prefixEllipsis}${slice}${suffixEllipsis}`;
        const snippetMatchStart = prefixEllipsis.length + rawPrefix.length;

        matches.push({
          id: `sm_${pageNum}_${matchOnPage}`,
          pageNumber: pageNum,
          matchIndexOnPage: matchOnPage,
          text: normalizedMatch,
          snippet,
          snippetMatchStart,
          snippetMatchLength: normalizedMatch.length,
          rects,
        });

        matchOnPage++;
        if (matches.length >= maxMatches) {
          onProgress?.(1);
          return matches;
        }
      }

      if (onProgress && (pageNum % 3 === 0 || pageNum === totalPages)) {
        onProgress(pageNum / totalPages);
      }
    }

    return matches;
  }
}

export const pdfService = new PDFService();
