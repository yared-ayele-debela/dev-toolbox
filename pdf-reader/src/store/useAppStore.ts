import { create } from 'zustand';
import {
  AnnotationColor,
  AnnotationItem,
  BookmarkItem,
  HighlightColor,
  HighlightItem,
  JumpPosition,
  JumpSource,
  MarkdownViewMode,
  NormalizedRect,
  PDFSearchState,
  PDFToolMode,
  RecentFile,
  SearchMatch,
  SidebarTab,
  TabItem,
  UserSettings,
  ViewMode,
  ZoomMode,
} from '../types';
import { pdfService } from '../services/pdfService';
import { fileService } from '../services/fileService';
import { dbService } from '../db/database';
import { findOutlineTitleForPage, generateId, getDocumentKey } from '../utils/geometry';

interface AppStoreState {
  tabs: TabItem[];
  activeTabId: string | null;
  recentFiles: RecentFile[];
  settings: UserSettings;
  isLoading: boolean;
  loadingMessage: string;

  // PDF Sidebar & Annotation/Highlight Tool State
  pdfSidebarOpen: boolean;
  pdfSidebarTab: SidebarTab;
  thumbnailColumns: 1 | 2;
  pdfToolMode: PDFToolMode;
  activeHighlightColor: HighlightColor;
  activeAnnotationColor: AnnotationColor;
  focusedItemId: string | null;

  // Per-tab PDF Search state & Markdown search trigger
  searchByTab: Record<string, PDFSearchState>;
  markdownSearchTrigger: number;

  // Document-scoped persistent data keyed by docKey
  bookmarksByDoc: Record<string, BookmarkItem[]>;
  highlightsByDoc: Record<string, HighlightItem[]>;
  annotationsByDoc: Record<string, AnnotationItem[]>;
  recentJumpsByDoc: Record<string, JumpPosition[]>;

  // Actions
  openDocument: (file: { name: string; path?: string; data: Uint8Array; initialPage?: number }) => Promise<void>;
  closeTab: (tabId: string) => void;
  setActiveTab: (tabId: string) => void;
  setCurrentPage: (tabId: string, page: number, options?: { fromScroll?: boolean }) => void;
  jumpToPage: (
    tabId: string,
    page: number,
    options?: { source?: JumpSource; label?: string; forceScroll?: boolean }
  ) => void;
  jumpBack: (tabId: string) => void;
  jumpForward: (tabId: string) => void;
  jumpToHistoryIndex: (tabId: string, index: number) => void;
  clearRecentJumps: (docKey: string, tabId?: string) => Promise<void>;
  setZoomMode: (tabId: string, mode: ZoomMode, customLevel?: number) => void;
  zoomIn: (tabId: string) => void;
  zoomOut: (tabId: string) => void;
  resetZoom: (tabId: string) => void;
  rotateClockwise: (tabId: string) => void;
  rotateCounterClockwise: (tabId: string) => void;
  setViewMode: (tabId: string, mode: ViewMode) => void;
  setMarkdownViewMode: (tabId: string, mode: MarkdownViewMode) => void;
  updateMarkdownContent: (tabId: string, content: string) => void;
  loadRecentFiles: () => Promise<void>;
  removeRecentFile: (path: string) => Promise<void>;
  loadSettings: () => Promise<void>;
  updateSettings: (newSettings: Partial<UserSettings>) => Promise<void>;

  // Sidebar & Tool Actions
  togglePdfSidebar: () => void;
  setPdfSidebarOpen: (open: boolean) => void;
  setPdfSidebarTab: (tab: SidebarTab) => void;
  setThumbnailColumns: (columns: 1 | 2) => void;
  setPdfToolMode: (mode: PDFToolMode) => void;
  setActiveHighlightColor: (color: HighlightColor) => void;
  setActiveAnnotationColor: (color: AnnotationColor) => void;
  setFocusedItemId: (id: string | null) => void;

  // Search Actions
  openSearch: (tabId: string) => void;
  closeSearch: (tabId: string) => void;
  setSearchQuery: (tabId: string, query: string) => void;
  setSearchOptions: (
    tabId: string,
    options: Partial<Pick<PDFSearchState, 'caseSensitive' | 'wholeWord'>>
  ) => void;
  setSearchSearching: (tabId: string, isSearching: boolean, progress?: number) => void;
  setSearchResults: (tabId: string, matches: SearchMatch[], isSearching?: boolean, progress?: number) => void;
  goToSearchMatch: (tabId: string, index: number) => void;
  nextSearchMatch: (tabId: string) => void;
  prevSearchMatch: (tabId: string) => void;
  triggerMarkdownSearch: () => void;

  // Metadata loading
  loadDocumentMetadata: (docKey: string) => Promise<void>;

  // Bookmark CRUD
  addBookmark: (params: {
    docKey: string;
    pageNumber: number;
    headingId?: string;
    title: string;
    note?: string;
  }) => Promise<BookmarkItem>;
  updateBookmark: (
    docKey: string,
    id: string,
    updates: Partial<Pick<BookmarkItem, 'title' | 'note'>>
  ) => Promise<void>;
  removeBookmark: (docKey: string, id: string) => Promise<void>;
  togglePageBookmark: (tabId: string, headingId?: string, customTitle?: string) => Promise<void>;

  // Highlight CRUD
  addHighlight: (params: {
    docKey: string;
    pageNumber: number;
    text: string;
    color: HighlightColor;
    rects: NormalizedRect[];
    note?: string;
  }) => Promise<HighlightItem>;
  updateHighlight: (
    docKey: string,
    id: string,
    updates: Partial<Pick<HighlightItem, 'color' | 'note'>>
  ) => Promise<void>;
  removeHighlight: (docKey: string, id: string) => Promise<void>;

  // Annotation CRUD
  addAnnotation: (params: {
    docKey: string;
    pageNumber: number;
    x: number;
    y: number;
    content?: string;
    color?: AnnotationColor;
  }) => Promise<AnnotationItem>;
  updateAnnotation: (
    docKey: string,
    id: string,
    updates: Partial<Pick<AnnotationItem, 'content' | 'color' | 'x' | 'y'>>
  ) => Promise<void>;
  removeAnnotation: (docKey: string, id: string) => Promise<void>;
}

const DEFAULT_SETTINGS: UserSettings = {
  defaultViewMode: 'continuous',
  defaultZoomMode: 'fit-width',
  defaultZoomLevel: 1.0,
  defaultMarkdownViewMode: 'rendered',
  theme: 'dark',
  isVimMode: false,
};

export const createDefaultSearchState = (): PDFSearchState => ({
  isOpen: false,
  query: '',
  caseSensitive: false,
  wholeWord: false,
  isSearching: false,
  progress: 0,
  matches: [],
  activeMatchIndex: -1,
});

function buildJumpLabel(tab: TabItem, pageNumber: number, customLabel?: string): string {
  if (customLabel && customLabel.trim().length > 0) {
    return customLabel.trim();
  }
  const outlineTitle = tab.fileType === 'pdf'
    ? findOutlineTitleForPage(tab.outline, pageNumber)
    : null;
  return outlineTitle ? `${outlineTitle}` : `Page ${pageNumber}`;
}

export const useAppStore = create<AppStoreState>((set, get) => ({
  tabs: [],
  activeTabId: null,
  recentFiles: [],
  settings: DEFAULT_SETTINGS,
  isLoading: false,
  loadingMessage: '',

  pdfSidebarOpen: true,
  pdfSidebarTab: 'thumbnails',
  thumbnailColumns: 1,
  pdfToolMode: 'select',
  activeHighlightColor: 'yellow',
  activeAnnotationColor: 'amber',
  focusedItemId: null,

  searchByTab: {},
  markdownSearchTrigger: 0,

  bookmarksByDoc: {},
  highlightsByDoc: {},
  annotationsByDoc: {},
  recentJumpsByDoc: {},

  openDocument: async ({ name, path, data, initialPage = 1 }) => {
    // If a tab with this path is already open, just activate it
    const { tabs, settings } = get();
    if (path) {
      const existingTab = tabs.find((t) => t.filePath === path);
      if (existingTab) {
        set({ activeTabId: existingTab.id });
        return;
      }
    }

    set({ isLoading: true, loadingMessage: `Loading ${name}...` });

    try {
      const tabId = `tab_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
      const docKey = getDocumentKey({ path, name, data });
      const isMarkdown = fileService.isMarkdownFile(name) || (path ? fileService.isMarkdownFile(path) : false);

      let newTab: TabItem;

      if (isMarkdown) {
        const text = new TextDecoder('utf-8').decode(data);
        newTab = {
          id: tabId,
          docKey,
          fileName: name,
          filePath: path,
          fileData: data,
          fileType: 'markdown',
          currentPage: 1,
          totalPages: 1,
          zoomMode: 'fit-width',
          zoomLevel: 1.0,
          rotation: 0,
          viewMode: 'continuous',
          markdownViewMode: settings.defaultMarkdownViewMode || 'rendered',
          markdownContent: text,
          pageDimensions: [],
          outline: [],
          jumpHistory: [],
          jumpHistoryIndex: -1,
          navigationNonce: 0,
          lastModified: Date.now(),
        };
      } else {
        const doc = await pdfService.loadDocument(tabId, data);
        const totalPages = doc.numPages;
        const [pageDimensions, outline] = await Promise.all([
          pdfService.extractPageDimensions(doc),
          pdfService.extractOutline(doc),
        ]);

        const startPage = Math.min(Math.max(1, initialPage), totalPages);
        const initialOutlineTitle = findOutlineTitleForPage(outline, startPage);
        const initialJump: JumpPosition = {
          id: generateId('jmp'),
          docKey,
          pageNumber: startPage,
          label: initialOutlineTitle || `Page ${startPage}`,
          source: 'initial',
          timestamp: Date.now(),
        };

        newTab = {
          id: tabId,
          docKey,
          fileName: name,
          filePath: path,
          fileData: data,
          fileType: 'pdf',
          currentPage: startPage,
          totalPages,
          zoomMode: settings.defaultZoomMode,
          zoomLevel: settings.defaultZoomLevel,
          rotation: 0,
          viewMode: settings.defaultViewMode,
          pageDimensions,
          outline,
          jumpHistory: [initialJump],
          jumpHistoryIndex: 0,
          navigationNonce: 0,
          lastModified: Date.now(),
        };
      }

      set((state) => ({
        tabs: [...state.tabs, newTab],
        activeTabId: tabId,
        isLoading: false,
        loadingMessage: '',
      }));

      // Load saved bookmarks, highlights, and annotations for this document
      await get().loadDocumentMetadata(docKey);

      // If document has a file path, save to SQLite recent files
      if (path) {
        await dbService.addRecentFile({
          path,
          title: name,
          lastOpened: Date.now(),
          lastPage: newTab.currentPage,
          totalPages: newTab.totalPages,
        });
        get().loadRecentFiles();
      }
    } catch (err: any) {
      console.error('Failed to open document:', err);
      set({ isLoading: false, loadingMessage: '' });
      alert(`Could not open document: ${err?.message || 'Unknown error'}`);
    }
  },

  closeTab: (tabId: string) => {
    const tabToClose = get().tabs.find((t) => t.id === tabId);
    if (tabToClose?.fileType === 'pdf') {
      pdfService.unloadDocument(tabId);
    }

    set((state) => {
      const newTabs = state.tabs.filter((t) => t.id !== tabId);
      let newActiveId = state.activeTabId;

      if (state.activeTabId === tabId) {
        if (newTabs.length > 0) {
          const closedIndex = state.tabs.findIndex((t) => t.id === tabId);
          const nextIndex = Math.min(closedIndex, newTabs.length - 1);
          newActiveId = newTabs[nextIndex].id;
        } else {
          newActiveId = null;
        }
      }

      const nextSearchByTab = { ...state.searchByTab };
      delete nextSearchByTab[tabId];

      return {
        tabs: newTabs,
        activeTabId: newActiveId,
        searchByTab: nextSearchByTab,
      };
    });
  },

  setActiveTab: (tabId: string) => {
    set({ activeTabId: tabId });
  },

  setCurrentPage: (tabId: string, page: number, options?: { fromScroll?: boolean }) => {
    const fromScroll = Boolean(options?.fromScroll);
    set((state) => {
      const tabs = state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const clampedPage = Math.min(Math.max(1, page), tab.totalPages);
        if (tab.filePath && clampedPage !== tab.currentPage) {
          dbService.updateRecentFilePage(tab.filePath, clampedPage);
        }
        return {
          ...tab,
          currentPage: clampedPage,
          navigationNonce: fromScroll ? tab.navigationNonce : tab.navigationNonce + 1,
        };
      });
      return { tabs };
    });
  },

  jumpToPage: (tabId, page, options) => {
    const source: JumpSource = options?.source ?? 'navigation';
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const targetPage = Math.min(Math.max(1, page), tab.totalPages);
    const now = Date.now();

    // Update page even if same page (forceScroll ensures viewer scrolls to active match/item)
    const originPage = tab.currentPage;
    const isPageChange = targetPage !== originPage;

    const history = tab.jumpHistory.slice(0, tab.jumpHistoryIndex + 1);
    const topEntry = history[history.length - 1];
    const jumpsToPersist: JumpPosition[] = [];

    if (isPageChange) {
      // Save where the user jumped FROM if they had scrolled away from the top history entry
      if (!topEntry || topEntry.pageNumber !== originPage) {
        const originEntry: JumpPosition = {
          id: generateId('jmp'),
          docKey: tab.docKey,
          pageNumber: originPage,
          label: buildJumpLabel(tab, originPage),
          source: 'navigation',
          timestamp: now - 1,
        };
        history.push(originEntry);
        jumpsToPersist.push(originEntry);
      }

      const targetEntry: JumpPosition = {
        id: generateId('jmp'),
        docKey: tab.docKey,
        pageNumber: targetPage,
        label: buildJumpLabel(tab, targetPage, options?.label),
        source,
        timestamp: now,
      };
      history.push(targetEntry);
      jumpsToPersist.push(targetEntry);
    }

    // Cap session history at 50 entries
    const trimmedHistory = history.length > 50 ? history.slice(history.length - 50) : history;
    const nextIndex = trimmedHistory.length - 1;

    if (tab.filePath && isPageChange) {
      dbService.updateRecentFilePage(tab.filePath, targetPage);
    }

    set((state) => {
      const tabs = state.tabs.map((t) => {
        if (t.id !== tabId) return t;
        return {
          ...t,
          currentPage: targetPage,
          jumpHistory: trimmedHistory,
          jumpHistoryIndex: nextIndex,
          navigationNonce: t.navigationNonce + 1,
        };
      });

      if (jumpsToPersist.length === 0) {
        return { tabs };
      }

      const existingRecent = state.recentJumpsByDoc[tab.docKey] || [];
      // Merge newest first, deduplicating consecutive entries to the same page
      const combined = [...jumpsToPersist.reverse(), ...existingRecent];
      const deduped: JumpPosition[] = [];
      for (const entry of combined) {
        const prev = deduped[deduped.length - 1];
        if (prev && prev.pageNumber === entry.pageNumber && prev.label === entry.label) {
          continue;
        }
        deduped.push(entry);
        if (deduped.length >= 25) break;
      }

      return {
        tabs,
        recentJumpsByDoc: {
          ...state.recentJumpsByDoc,
          [tab.docKey]: deduped,
        },
      };
    });

    for (const entry of jumpsToPersist) {
      dbService.saveJumpPosition(entry);
    }
  },

  jumpBack: (tabId: string) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    // If the user has scrolled away from the current history entry, jumping back returns to that entry first
    const currentEntry = tab.jumpHistory[tab.jumpHistoryIndex];
    if (currentEntry && currentEntry.pageNumber !== tab.currentPage) {
      // Save current scrolled spot as a forward entry so user can go forward back to it
      const now = Date.now();
      const scrolledSpot: JumpPosition = {
        id: generateId('jmp'),
        docKey: tab.docKey,
        pageNumber: tab.currentPage,
        label: buildJumpLabel(tab, tab.currentPage),
        source: 'navigation',
        timestamp: now,
      };
      const nextHistory = [...tab.jumpHistory.slice(0, tab.jumpHistoryIndex + 1), scrolledSpot];
      const targetIndex = tab.jumpHistoryIndex;
      const targetPage = currentEntry.pageNumber;

      if (tab.filePath) {
        dbService.updateRecentFilePage(tab.filePath, targetPage);
      }

      set((state) => ({
        tabs: state.tabs.map((t) =>
          t.id === tabId
            ? {
                ...t,
                currentPage: targetPage,
                jumpHistory: nextHistory,
                jumpHistoryIndex: targetIndex,
                navigationNonce: t.navigationNonce + 1,
              }
            : t
        ),
      }));
      return;
    }

    if (tab.jumpHistoryIndex <= 0) return;
    const nextIndex = tab.jumpHistoryIndex - 1;
    const targetEntry = tab.jumpHistory[nextIndex];
    if (!targetEntry) return;

    if (tab.filePath) {
      dbService.updateRecentFilePage(tab.filePath, targetEntry.pageNumber);
    }

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              currentPage: targetEntry.pageNumber,
              jumpHistoryIndex: nextIndex,
              navigationNonce: t.navigationNonce + 1,
            }
          : t
      ),
    }));
  },

  jumpForward: (tabId: string) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (tab.jumpHistoryIndex >= tab.jumpHistory.length - 1) return;

    const nextIndex = tab.jumpHistoryIndex + 1;
    const targetEntry = tab.jumpHistory[nextIndex];
    if (!targetEntry) return;

    if (tab.filePath) {
      dbService.updateRecentFilePage(tab.filePath, targetEntry.pageNumber);
    }

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              currentPage: targetEntry.pageNumber,
              jumpHistoryIndex: nextIndex,
              navigationNonce: t.navigationNonce + 1,
            }
          : t
      ),
    }));
  },

  jumpToHistoryIndex: (tabId: string, index: number) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;
    if (index < 0 || index >= tab.jumpHistory.length) return;
    const targetEntry = tab.jumpHistory[index];
    if (!targetEntry) return;

    if (tab.filePath) {
      dbService.updateRecentFilePage(tab.filePath, targetEntry.pageNumber);
    }

    set((state) => ({
      tabs: state.tabs.map((t) =>
        t.id === tabId
          ? {
              ...t,
              currentPage: targetEntry.pageNumber,
              jumpHistoryIndex: index,
              navigationNonce: t.navigationNonce + 1,
            }
          : t
      ),
    }));
  },

  clearRecentJumps: async (docKey: string, tabId?: string) => {
    await dbService.clearRecentJumps(docKey);
    set((state) => ({
      recentJumpsByDoc: {
        ...state.recentJumpsByDoc,
        [docKey]: [],
      },
      tabs: state.tabs.map((t) => {
        if (tabId && t.id !== tabId) return t;
        if (!tabId && t.docKey !== docKey) return t;
        const currentJump: JumpPosition = {
          id: generateId('jmp'),
          docKey: t.docKey,
          pageNumber: t.currentPage,
          label: buildJumpLabel(t, t.currentPage),
          source: 'initial',
          timestamp: Date.now(),
        };
        return {
          ...t,
          jumpHistory: [currentJump],
          jumpHistoryIndex: 0,
        };
      }),
    }));
  },

  setZoomMode: (tabId: string, mode: ZoomMode, customLevel?: number) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          zoomMode: mode,
          zoomLevel: customLevel !== undefined ? customLevel : tab.zoomLevel,
        };
      }),
    }));
  },

  zoomIn: (tabId: string) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const newZoom = Math.min(5.0, Number((tab.zoomLevel + 0.25).toFixed(2)));
        return {
          ...tab,
          zoomMode: 'custom',
          zoomLevel: newZoom,
        };
      }),
    }));
  },

  zoomOut: (tabId: string) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        const newZoom = Math.max(0.25, Number((tab.zoomLevel - 0.25).toFixed(2)));
        return {
          ...tab,
          zoomMode: 'custom',
          zoomLevel: newZoom,
        };
      }),
    }));
  },

  resetZoom: (tabId: string) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          zoomMode: 'custom',
          zoomLevel: 1.0,
        };
      }),
    }));
  },

  rotateClockwise: (tabId: string) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          rotation: (tab.rotation + 90) % 360,
        };
      }),
    }));
  },

  rotateCounterClockwise: (tabId: string) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          rotation: (tab.rotation + 270) % 360,
        };
      }),
    }));
  },

  setViewMode: (tabId: string, mode: ViewMode) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return { ...tab, viewMode: mode };
      }),
    }));
  },

  setMarkdownViewMode: (tabId: string, mode: MarkdownViewMode) => {
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return { ...tab, markdownViewMode: mode };
      }),
    }));
  },

  updateMarkdownContent: (tabId: string, content: string) => {
    const encoder = new TextEncoder();
    const data = encoder.encode(content);
    set((state) => ({
      tabs: state.tabs.map((tab) => {
        if (tab.id !== tabId) return tab;
        return {
          ...tab,
          markdownContent: content,
          fileData: data,
          lastModified: Date.now(),
        };
      }),
    }));
  },

  loadRecentFiles: async () => {
    const recents = await dbService.getRecentFiles(15);
    set({ recentFiles: recents });
  },

  removeRecentFile: async (path: string) => {
    await dbService.removeRecentFile(path);
    get().loadRecentFiles();
  },

  loadSettings: async () => {
    const settings = await dbService.getSetting<UserSettings>('app_settings', DEFAULT_SETTINGS);
    set({ settings });
  },

  updateSettings: async (newSettings: Partial<UserSettings>) => {
    const updated = { ...get().settings, ...newSettings };
    set({ settings: updated });
    await dbService.setSetting('app_settings', updated);
  },

  // Sidebar & Tool Actions
  togglePdfSidebar: () => {
    set((state) => ({ pdfSidebarOpen: !state.pdfSidebarOpen }));
  },

  setPdfSidebarOpen: (open: boolean) => {
    set({ pdfSidebarOpen: open });
  },

  setPdfSidebarTab: (tab: SidebarTab) => {
    set({ pdfSidebarTab: tab, pdfSidebarOpen: true });
  },

  setThumbnailColumns: (columns: 1 | 2) => {
    set({ thumbnailColumns: columns });
  },

  setPdfToolMode: (mode: PDFToolMode) => {
    set({ pdfToolMode: mode });
  },

  setActiveHighlightColor: (color: HighlightColor) => {
    set({ activeHighlightColor: color });
  },

  setActiveAnnotationColor: (color: AnnotationColor) => {
    set({ activeAnnotationColor: color });
  },

  setFocusedItemId: (id: string | null) => {
    set({ focusedItemId: id });
  },

  // Search Actions
  openSearch: (tabId: string) => {
    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          isOpen: true,
        },
      },
    }));
  },

  closeSearch: (tabId: string) => {
    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          isOpen: false,
          isSearching: false,
          matches: [],
          activeMatchIndex: -1,
        },
      },
    }));
  },

  setSearchQuery: (tabId: string, query: string) => {
    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          query,
          isOpen: true,
        },
      },
    }));
  },

  setSearchOptions: (tabId, options) => {
    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          ...options,
        },
      },
    }));
  },

  setSearchSearching: (tabId, isSearching, progress = 0) => {
    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          isSearching,
          progress,
        },
      },
    }));
  },

  setSearchResults: (tabId, matches, isSearching = false, progress = 1) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    const currentPage = tab?.currentPage ?? 1;

    // Default active match to first match on or after current page
    let nextActiveIndex = -1;
    if (matches.length > 0) {
      const onOrAfter = matches.findIndex((m) => m.pageNumber >= currentPage);
      nextActiveIndex = onOrAfter !== -1 ? onOrAfter : 0;
    }

    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...(state.searchByTab[tabId] || createDefaultSearchState()),
          matches,
          isSearching,
          progress,
          activeMatchIndex: nextActiveIndex,
        },
      },
    }));

    if (nextActiveIndex >= 0 && matches[nextActiveIndex]) {
      const target = matches[nextActiveIndex];
      const query = get().searchByTab[tabId]?.query?.trim() || target.text;
      get().jumpToPage(tabId, target.pageNumber, {
        source: 'search',
        label: `Search: "${query}"`,
        forceScroll: true,
      });
    }
  },

  goToSearchMatch: (tabId: string, index: number) => {
    const search = get().searchByTab[tabId];
    if (!search || search.matches.length === 0) return;

    const total = search.matches.length;
    const wrapped = ((index % total) + total) % total;
    const match = search.matches[wrapped];

    set((state) => ({
      searchByTab: {
        ...state.searchByTab,
        [tabId]: {
          ...search,
          activeMatchIndex: wrapped,
        },
      },
    }));

    if (match) {
      get().jumpToPage(tabId, match.pageNumber, {
        source: 'search',
        label: `Search: "${search.query.trim() || match.text}"`,
        forceScroll: true,
      });
    }
  },

  nextSearchMatch: (tabId: string) => {
    const search = get().searchByTab[tabId];
    if (!search || search.matches.length === 0) return;
    get().goToSearchMatch(tabId, search.activeMatchIndex + 1);
  },

  prevSearchMatch: (tabId: string) => {
    const search = get().searchByTab[tabId];
    if (!search || search.matches.length === 0) return;
    get().goToSearchMatch(tabId, search.activeMatchIndex - 1);
  },

  triggerMarkdownSearch: () => {
    set((state) => ({ markdownSearchTrigger: state.markdownSearchTrigger + 1 }));
  },

  loadDocumentMetadata: async (docKey: string) => {
    try {
      const [bookmarks, highlights, annotations, recentJumps] = await Promise.all([
        dbService.getBookmarks(docKey),
        dbService.getHighlights(docKey),
        dbService.getAnnotations(docKey),
        dbService.getRecentJumps(docKey, 25),
      ]);

      set((state) => ({
        bookmarksByDoc: { ...state.bookmarksByDoc, [docKey]: bookmarks },
        highlightsByDoc: { ...state.highlightsByDoc, [docKey]: highlights },
        annotationsByDoc: { ...state.annotationsByDoc, [docKey]: annotations },
        recentJumpsByDoc: { ...state.recentJumpsByDoc, [docKey]: recentJumps },
      }));
    } catch (err) {
      console.error('Failed to load document metadata:', err);
    }
  },

  addBookmark: async ({ docKey, pageNumber, headingId, title, note }) => {
    const bookmark: BookmarkItem = {
      id: generateId('bm'),
      docKey,
      pageNumber,
      headingId,
      title: title.trim() || `Page ${pageNumber}`,
      note: note?.trim() || undefined,
      createdAt: Date.now(),
    };

    set((state) => {
      const existing = state.bookmarksByDoc[docKey] || [];
      const next = [...existing, bookmark].sort((a, b) =>
        a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber
      );
      return {
        bookmarksByDoc: { ...state.bookmarksByDoc, [docKey]: next },
      };
    });

    await dbService.saveBookmark(bookmark);
    return bookmark;
  },

  updateBookmark: async (docKey, id, updates) => {
    let updatedItem: BookmarkItem | null = null;
    set((state) => {
      const list = state.bookmarksByDoc[docKey] || [];
      const next = list.map((bm) => {
        if (bm.id !== id) return bm;
        updatedItem = {
          ...bm,
          title: updates.title !== undefined ? updates.title.trim() || `Page ${bm.pageNumber}` : bm.title,
          note: updates.note !== undefined ? updates.note.trim() || undefined : bm.note,
        };
        return updatedItem;
      });
      return {
        bookmarksByDoc: { ...state.bookmarksByDoc, [docKey]: next },
      };
    });

    if (updatedItem) {
      await dbService.saveBookmark(updatedItem);
    }
  },

  removeBookmark: async (docKey, id) => {
    set((state) => ({
      bookmarksByDoc: {
        ...state.bookmarksByDoc,
        [docKey]: (state.bookmarksByDoc[docKey] || []).filter((bm) => bm.id !== id),
      },
    }));
    await dbService.deleteBookmark(id);
  },

  togglePageBookmark: async (tabId, headingId, customTitle) => {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (!tab) return;

    const list = get().bookmarksByDoc[tab.docKey] || [];
    const existing = headingId
      ? list.find((bm) => bm.headingId === headingId)
      : list.find((bm) => bm.pageNumber === tab.currentPage && !bm.headingId);

    if (existing) {
      await get().removeBookmark(tab.docKey, existing.id);
      return;
    }

    const outlineTitle = tab.fileType === 'pdf'
      ? findOutlineTitleForPage(tab.outline, tab.currentPage)
      : null;

    const title = customTitle?.trim()
      || (outlineTitle ? `${outlineTitle} (p. ${tab.currentPage})` : `Page ${tab.currentPage}`);

    await get().addBookmark({
      docKey: tab.docKey,
      pageNumber: tab.currentPage,
      headingId,
      title,
    });
  },

  addHighlight: async ({ docKey, pageNumber, text, color, rects, note }) => {
    const now = Date.now();
    const highlight: HighlightItem = {
      id: generateId('hl'),
      docKey,
      pageNumber,
      text: text.trim(),
      color,
      rects,
      note: note?.trim() || undefined,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => {
      const existing = state.highlightsByDoc[docKey] || [];
      const next = [...existing, highlight].sort((a, b) =>
        a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber
      );
      return {
        highlightsByDoc: { ...state.highlightsByDoc, [docKey]: next },
      };
    });

    await dbService.saveHighlight(highlight);
    return highlight;
  },

  updateHighlight: async (docKey, id, updates) => {
    let updatedItem: HighlightItem | null = null;
    set((state) => {
      const list = state.highlightsByDoc[docKey] || [];
      const next = list.map((hl) => {
        if (hl.id !== id) return hl;
        updatedItem = {
          ...hl,
          color: updates.color !== undefined ? updates.color : hl.color,
          note: updates.note !== undefined ? updates.note.trim() || undefined : hl.note,
          updatedAt: Date.now(),
        };
        return updatedItem;
      });
      return {
        highlightsByDoc: { ...state.highlightsByDoc, [docKey]: next },
      };
    });

    if (updatedItem) {
      await dbService.saveHighlight(updatedItem);
    }
  },

  removeHighlight: async (docKey, id) => {
    set((state) => ({
      highlightsByDoc: {
        ...state.highlightsByDoc,
        [docKey]: (state.highlightsByDoc[docKey] || []).filter((hl) => hl.id !== id),
      },
      focusedItemId: state.focusedItemId === id ? null : state.focusedItemId,
    }));
    await dbService.deleteHighlight(id);
  },

  addAnnotation: async ({ docKey, pageNumber, x, y, content = '', color }) => {
    const now = Date.now();
    const annotation: AnnotationItem = {
      id: generateId('ann'),
      docKey,
      pageNumber,
      x,
      y,
      content,
      color: color || get().activeAnnotationColor,
      createdAt: now,
      updatedAt: now,
    };

    set((state) => {
      const existing = state.annotationsByDoc[docKey] || [];
      const next = [...existing, annotation].sort((a, b) =>
        a.pageNumber === b.pageNumber ? a.createdAt - b.createdAt : a.pageNumber - b.pageNumber
      );
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docKey]: next },
        focusedItemId: annotation.id,
      };
    });

    await dbService.saveAnnotation(annotation);
    return annotation;
  },

  updateAnnotation: async (docKey, id, updates) => {
    let updatedItem: AnnotationItem | null = null;
    set((state) => {
      const list = state.annotationsByDoc[docKey] || [];
      const next = list.map((ann) => {
        if (ann.id !== id) return ann;
        updatedItem = {
          ...ann,
          content: updates.content !== undefined ? updates.content : ann.content,
          color: updates.color !== undefined ? updates.color : ann.color,
          x: updates.x !== undefined ? updates.x : ann.x,
          y: updates.y !== undefined ? updates.y : ann.y,
          updatedAt: Date.now(),
        };
        return updatedItem;
      });
      return {
        annotationsByDoc: { ...state.annotationsByDoc, [docKey]: next },
      };
    });

    if (updatedItem) {
      await dbService.saveAnnotation(updatedItem);
    }
  },

  removeAnnotation: async (docKey, id) => {
    set((state) => ({
      annotationsByDoc: {
        ...state.annotationsByDoc,
        [docKey]: (state.annotationsByDoc[docKey] || []).filter((ann) => ann.id !== id),
      },
      focusedItemId: state.focusedItemId === id ? null : state.focusedItemId,
    }));
    await dbService.deleteAnnotation(id);
  },
}));
