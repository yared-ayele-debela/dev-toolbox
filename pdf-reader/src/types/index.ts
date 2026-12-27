export type ViewMode = 'continuous' | 'single' | 'two-page';

export type ZoomMode = 'fit-width' | 'fit-page' | 'custom';

export type DocumentType = 'pdf' | 'markdown';

export type MarkdownViewMode = 'rendered' | 'raw' | 'split';

export type PDFToolMode = 'select' | 'highlight' | 'annotate';

export type SidebarTab = 'thumbnails' | 'outline' | 'bookmarks' | 'annotations';

export type JumpSource =
  | 'initial'
  | 'outline'
  | 'bookmark'
  | 'search'
  | 'thumbnail'
  | 'annotation'
  | 'highlight'
  | 'page-input'
  | 'navigation';

export interface JumpPosition {
  id: string;
  docKey: string;
  pageNumber: number;
  label: string;
  source: JumpSource;
  timestamp: number;
}

export interface SearchMatch {
  id: string;
  pageNumber: number;
  matchIndexOnPage: number;
  text: string;
  snippet: string;
  snippetMatchStart: number;
  snippetMatchLength: number;
  rects: NormalizedRect[];
}

export interface PDFSearchState {
  isOpen: boolean;
  query: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  isSearching: boolean;
  progress: number;
  matches: SearchMatch[];
  activeMatchIndex: number;
}

export type HighlightColor = 'yellow' | 'green' | 'blue' | 'pink' | 'purple';

export type AnnotationColor = 'amber' | 'indigo' | 'emerald' | 'rose' | 'sky';

export interface PageDimension {
  pageNumber: number;
  width: number;
  height: number;
}

export interface MarkdownHeading {
  id: string;
  level: number;
  text: string;
}

export interface OutlineItem {
  id: string;
  title: string;
  pageNumber: number | null;
  bold?: boolean;
  italic?: boolean;
  children: OutlineItem[];
}

export interface NormalizedRect {
  /** Normalized coordinates (0..1) in canonical unrotated page space (user rotation = 0). */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface HighlightItem {
  id: string;
  docKey: string;
  pageNumber: number;
  text: string;
  color: HighlightColor;
  rects: NormalizedRect[];
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export interface AnnotationItem {
  id: string;
  docKey: string;
  pageNumber: number;
  /** Canonical normalized coordinates (0..1) in unrotated page space (user rotation = 0). */
  x: number;
  y: number;
  content: string;
  color: AnnotationColor;
  createdAt: number;
  updatedAt: number;
}

export interface BookmarkItem {
  id: string;
  docKey: string;
  pageNumber: number;
  headingId?: string;
  title: string;
  note?: string;
  createdAt: number;
}

export interface TabItem {
  id: string;
  docKey: string;
  filePath?: string;
  fileName: string;
  fileData?: Uint8Array;
  fileType: DocumentType;
  currentPage: number;
  totalPages: number;
  zoomMode: ZoomMode;
  zoomLevel: number; // 1.0 = 100%
  rotation: number; // 0, 90, 180, 270
  viewMode: ViewMode;
  markdownViewMode?: MarkdownViewMode;
  markdownContent?: string;
  pageDimensions: PageDimension[];
  outline: OutlineItem[];
  jumpHistory: JumpPosition[];
  jumpHistoryIndex: number;
  navigationNonce: number;
  lastModified?: number;
}

export interface RecentFile {
  id?: number;
  path: string;
  title: string;
  lastOpened: number;
  lastPage: number;
  totalPages: number;
  fileType?: DocumentType;
}

export interface UserSettings {
  defaultViewMode: ViewMode;
  defaultZoomMode: ZoomMode;
  defaultZoomLevel: number;
  defaultMarkdownViewMode?: MarkdownViewMode;
  theme: 'dark' | 'light' | 'system';
  isVimMode: boolean;
}

