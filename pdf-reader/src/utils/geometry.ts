import {
  AnnotationColor,
  AnnotationItem,
  BookmarkItem,
  HighlightColor,
  HighlightItem,
  NormalizedRect,
  OutlineItem,
} from '../types';

/**
 * Computes a stable persistence key for a document.
 * Prefers the absolute file path; falls back to filename + byte size for browser drag-and-drop.
 */
export function getDocumentKey(file: {
  path?: string;
  filePath?: string;
  name?: string;
  fileName?: string;
  data?: Uint8Array;
  fileData?: Uint8Array;
}): string {
  const path = file.path || file.filePath;
  if (path && path.trim().length > 0) {
    return path;
  }
  const name = file.name || file.fileName || 'untitled';
  const size = file.data?.byteLength ?? file.fileData?.byteLength ?? 0;
  return `local:${name}:${size}`;
}

export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

function normalizeRotation(rotation: number): 0 | 90 | 180 | 270 {
  const mod = ((rotation % 360) + 360) % 360;
  if (mod === 90 || mod === 180 || mod === 270) return mod;
  return 0;
}

function clamp01(val: number): number {
  return Math.max(0, Math.min(1, val));
}

/**
 * Converts a normalized rect from currently displayed (rotated) page space
 * back to canonical unrotated (rotation = 0) page space.
 */
export function displayToCanonicalRect(rect: NormalizedRect, rotation: number): NormalizedRect {
  const r = normalizeRotation(rotation);
  const { x, y, width: w, height: h } = rect;
  switch (r) {
    case 90:
      return {
        x: clamp01(y),
        y: clamp01(1 - (x + w)),
        width: clamp01(h),
        height: clamp01(w),
      };
    case 180:
      return {
        x: clamp01(1 - (x + w)),
        y: clamp01(1 - (y + h)),
        width: clamp01(w),
        height: clamp01(h),
      };
    case 270:
      return {
        x: clamp01(1 - (y + h)),
        y: clamp01(x),
        width: clamp01(h),
        height: clamp01(w),
      };
    case 0:
    default:
      return {
        x: clamp01(x),
        y: clamp01(y),
        width: clamp01(w),
        height: clamp01(h),
      };
  }
}

/**
 * Converts a normalized rect from canonical unrotated (rotation = 0) page space
 * to the currently displayed (rotated) page space.
 */
export function canonicalToDisplayRect(rect: NormalizedRect, rotation: number): NormalizedRect {
  const r = normalizeRotation(rotation);
  const { x, y, width: w, height: h } = rect;
  switch (r) {
    case 90:
      return {
        x: clamp01(1 - (y + h)),
        y: clamp01(x),
        width: clamp01(h),
        height: clamp01(w),
      };
    case 180:
      return {
        x: clamp01(1 - (x + w)),
        y: clamp01(1 - (y + h)),
        width: clamp01(w),
        height: clamp01(h),
      };
    case 270:
      return {
        x: clamp01(y),
        y: clamp01(1 - (x + w)),
        width: clamp01(h),
        height: clamp01(w),
      };
    case 0:
    default:
      return {
        x: clamp01(x),
        y: clamp01(y),
        width: clamp01(w),
        height: clamp01(h),
      };
  }
}

/**
 * Converts a normalized point from currently displayed (rotated) page space
 * back to canonical unrotated (rotation = 0) page space.
 */
export function displayToCanonicalPoint(
  point: { x: number; y: number },
  rotation: number
): { x: number; y: number } {
  const r = normalizeRotation(rotation);
  const { x, y } = point;
  switch (r) {
    case 90:
      return { x: clamp01(y), y: clamp01(1 - x) };
    case 180:
      return { x: clamp01(1 - x), y: clamp01(1 - y) };
    case 270:
      return { x: clamp01(1 - y), y: clamp01(x) };
    case 0:
    default:
      return { x: clamp01(x), y: clamp01(y) };
  }
}

/**
 * Converts a normalized point from canonical unrotated (rotation = 0) page space
 * to the currently displayed (rotated) page space.
 */
export function canonicalToDisplayPoint(
  point: { x: number; y: number },
  rotation: number
): { x: number; y: number } {
  const r = normalizeRotation(rotation);
  const { x, y } = point;
  switch (r) {
    case 90:
      return { x: clamp01(1 - y), y: clamp01(x) };
    case 180:
      return { x: clamp01(1 - x), y: clamp01(1 - y) };
    case 270:
      return { x: clamp01(y), y: clamp01(1 - x) };
    case 0:
    default:
      return { x: clamp01(x), y: clamp01(y) };
  }
}

/**
 * Converts DOMRects from a text selection range into clean, merged normalized rects
 * in canonical (unrotated) page space.
 */
export function extractNormalizedRectsFromRange(
  range: Range,
  pageElement: HTMLElement,
  rotation: number
): NormalizedRect[] {
  const pageRect = pageElement.getBoundingClientRect();
  if (pageRect.width <= 0 || pageRect.height <= 0) return [];

  const rawClientRects = Array.from(range.getClientRects()).filter(
    (r) => r.width >= 1.5 && r.height >= 1.5
  );

  // Clip rects to the target page bounds and convert to page-relative pixels
  const clipped: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  for (const r of rawClientRects) {
    const left = Math.max(pageRect.left, r.left);
    const right = Math.min(pageRect.right, r.right);
    const top = Math.max(pageRect.top, r.top);
    const bottom = Math.min(pageRect.bottom, r.bottom);
    if (right - left >= 1.5 && bottom - top >= 1.5) {
      clipped.push({
        left: left - pageRect.left,
        top: top - pageRect.top,
        right: right - pageRect.left,
        bottom: bottom - pageRect.top,
      });
    }
  }

  if (clipped.length === 0) return [];

  // Sort top-to-bottom then left-to-right and merge overlapping/adjacent rects on the same line
  clipped.sort((a, b) => (Math.abs(a.top - b.top) < 4 ? a.left - b.left : a.top - b.top));

  const merged: Array<{ left: number; top: number; right: number; bottom: number }> = [];
  for (const rect of clipped) {
    const prev = merged[merged.length - 1];
    if (prev) {
      const verticalOverlap =
        Math.min(prev.bottom, rect.bottom) - Math.max(prev.top, rect.top);
      const minHeight = Math.min(prev.bottom - prev.top, rect.bottom - rect.top);
      const sameLine = minHeight > 0 && verticalOverlap / minHeight > 0.5;
      const horizontallyClose = rect.left <= prev.right + 6 && rect.right >= prev.left - 2;

      if (sameLine && horizontallyClose) {
        prev.left = Math.min(prev.left, rect.left);
        prev.right = Math.max(prev.right, rect.right);
        prev.top = Math.min(prev.top, rect.top);
        prev.bottom = Math.max(prev.bottom, rect.bottom);
        continue;
      }
    }
    merged.push({ ...rect });
  }

  return merged.map((r) => {
    const displayNorm: NormalizedRect = {
      x: r.left / pageRect.width,
      y: r.top / pageRect.height,
      width: (r.right - r.left) / pageRect.width,
      height: (r.bottom - r.top) / pageRect.height,
    };
    return displayToCanonicalRect(displayNorm, rotation);
  });
}

export interface HighlightColorConfig {
  id: HighlightColor;
  label: string;
  swatch: string;
  fill: string;
  border: string;
  badgeBg: string;
  badgeText: string;
}

export const HIGHLIGHT_COLORS: Record<HighlightColor, HighlightColorConfig> = {
  yellow: {
    id: 'yellow',
    label: 'Yellow',
    swatch: '#facc15',
    fill: 'rgba(250, 204, 21, 0.42)',
    border: 'rgba(234, 179, 8, 0.8)',
    badgeBg: 'bg-yellow-500/20',
    badgeText: 'text-yellow-300',
  },
  green: {
    id: 'green',
    label: 'Green',
    swatch: '#4ade80',
    fill: 'rgba(74, 222, 128, 0.38)',
    border: 'rgba(34, 197, 94, 0.8)',
    badgeBg: 'bg-emerald-500/20',
    badgeText: 'text-emerald-300',
  },
  blue: {
    id: 'blue',
    label: 'Blue',
    swatch: '#60a5fa',
    fill: 'rgba(96, 165, 250, 0.38)',
    border: 'rgba(59, 130, 246, 0.8)',
    badgeBg: 'bg-sky-500/20',
    badgeText: 'text-sky-300',
  },
  pink: {
    id: 'pink',
    label: 'Pink',
    swatch: '#f472b6',
    fill: 'rgba(244, 114, 182, 0.38)',
    border: 'rgba(236, 72, 153, 0.8)',
    badgeBg: 'bg-pink-500/20',
    badgeText: 'text-pink-300',
  },
  purple: {
    id: 'purple',
    label: 'Purple',
    swatch: '#c084fc',
    fill: 'rgba(192, 132, 252, 0.38)',
    border: 'rgba(168, 85, 247, 0.8)',
    badgeBg: 'bg-purple-500/20',
    badgeText: 'text-purple-300',
  },
};

export const HIGHLIGHT_COLOR_LIST: HighlightColor[] = ['yellow', 'green', 'blue', 'pink', 'purple'];

export interface AnnotationColorConfig {
  id: AnnotationColor;
  label: string;
  swatch: string;
  pinBg: string;
  pinBorder: string;
  cardBorder: string;
  badgeBg: string;
  badgeText: string;
}

export const ANNOTATION_COLORS: Record<AnnotationColor, AnnotationColorConfig> = {
  amber: {
    id: 'amber',
    label: 'Amber',
    swatch: '#f59e0b',
    pinBg: 'bg-amber-400',
    pinBorder: 'border-amber-600',
    cardBorder: 'border-amber-500/50',
    badgeBg: 'bg-amber-500/20',
    badgeText: 'text-amber-300',
  },
  indigo: {
    id: 'indigo',
    label: 'Indigo',
    swatch: '#6366f1',
    pinBg: 'bg-indigo-500',
    pinBorder: 'border-indigo-700',
    cardBorder: 'border-indigo-500/50',
    badgeBg: 'bg-indigo-500/20',
    badgeText: 'text-indigo-300',
  },
  emerald: {
    id: 'emerald',
    label: 'Emerald',
    swatch: '#10b981',
    pinBg: 'bg-emerald-500',
    pinBorder: 'border-emerald-700',
    cardBorder: 'border-emerald-500/50',
    badgeBg: 'bg-emerald-500/20',
    badgeText: 'text-emerald-300',
  },
  rose: {
    id: 'rose',
    label: 'Rose',
    swatch: '#f43f5e',
    pinBg: 'bg-rose-500',
    pinBorder: 'border-rose-700',
    cardBorder: 'border-rose-500/50',
    badgeBg: 'bg-rose-500/20',
    badgeText: 'text-rose-300',
  },
  sky: {
    id: 'sky',
    label: 'Sky',
    swatch: '#0ea5e9',
    pinBg: 'bg-sky-500',
    pinBorder: 'border-sky-700',
    cardBorder: 'border-sky-500/50',
    badgeBg: 'bg-sky-500/20',
    badgeText: 'text-sky-300',
  },
};

export const ANNOTATION_COLOR_LIST: AnnotationColor[] = ['amber', 'indigo', 'emerald', 'rose', 'sky'];

/**
 * Finds the best-matching outline section title for a given page number.
 */
export function findOutlineTitleForPage(outline: OutlineItem[], pageNumber: number): string | null {
  let bestTitle: string | null = null;
  let bestPage = -1;

  const visit = (items: OutlineItem[]) => {
    for (const item of items) {
      if (item.pageNumber !== null && item.pageNumber <= pageNumber && item.pageNumber >= bestPage) {
        bestPage = item.pageNumber;
        bestTitle = item.title;
      }
      if (item.children.length > 0) {
        visit(item.children);
      }
    }
  };

  visit(outline);
  return bestTitle;
}

/**
 * Formats a document's bookmarks, highlights, and annotations as clean Markdown for export/copy.
 */
export function exportDocumentNotesToMarkdown(params: {
  fileName: string;
  bookmarks: BookmarkItem[];
  highlights: HighlightItem[];
  annotations: AnnotationItem[];
}): string {
  const { fileName, bookmarks, highlights, annotations } = params;
  const lines: string[] = [`# Notes for ${fileName}`, ''];

  if (bookmarks.length > 0) {
    lines.push('## Bookmarks', '');
    const sorted = [...bookmarks].sort((a, b) => a.pageNumber - b.pageNumber);
    for (const bm of sorted) {
      lines.push(`- **Page ${bm.pageNumber}** — ${bm.title}${bm.note ? `: ${bm.note}` : ''}`);
    }
    lines.push('');
  }

  if (highlights.length > 0) {
    lines.push('## Highlights', '');
    const sorted = [...highlights].sort((a, b) =>
      a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber
    );
    for (const hl of sorted) {
      lines.push(`- **Page ${hl.pageNumber}** (${hl.color}):`);
      lines.push(`  > ${hl.text.replace(/\n/g, '\n  > ')}`);
      if (hl.note?.trim()) {
        lines.push(`  - *Note:* ${hl.note.trim()}`);
      }
    }
    lines.push('');
  }

  if (annotations.length > 0) {
    lines.push('## Annotations', '');
    const sorted = [...annotations].sort((a, b) =>
      a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber
    );
    for (const ann of sorted) {
      lines.push(`- **Page ${ann.pageNumber}**: ${ann.content.trim() || '(Empty note)'}`);
    }
    lines.push('');
  }

  return lines.join('\n').trim() + '\n';
}
