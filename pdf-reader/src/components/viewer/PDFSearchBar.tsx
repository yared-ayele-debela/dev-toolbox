import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { TabItem } from '../../types';
import { createDefaultSearchState, useAppStore } from '../../store/useAppStore';
import { pdfService } from '../../services/pdfService';
import {
  ChevronDown,
  ChevronUp,
  List,
  Loader2,
  Search,
  WholeWord,
  CaseSensitive,
  X,
} from 'lucide-react';

interface PDFSearchBarProps {
  tab: TabItem;
  doc: pdfjsLib.PDFDocumentProxy;
}

const DEFAULT_SEARCH = createDefaultSearchState();

export const PDFSearchBar: React.FC<PDFSearchBarProps> = ({ tab, doc }) => {
  const search = useAppStore((s) => s.searchByTab[tab.id] ?? DEFAULT_SEARCH);
  const {
    closeSearch,
    setSearchQuery,
    setSearchOptions,
    setSearchSearching,
    setSearchResults,
    goToSearchMatch,
    nextSearchMatch,
    prevSearchMatch,
  } = useAppStore();

  const inputRef = useRef<HTMLInputElement>(null);
  const activeResultRef = useRef<HTMLButtonElement>(null);
  const [resultsExpanded, setResultsExpanded] = useState(false);

  // Focus & select search input when opened
  useEffect(() => {
    if (search.isOpen) {
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
  }, [search.isOpen]);

  // Listen for repeated Ctrl+F while already open to re-focus & select input
  useEffect(() => {
    if (!search.isOpen) return;
    const onRefocus = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onRefocus);
    return () => window.removeEventListener('keydown', onRefocus);
  }, [search.isOpen]);

  // Execute debounced full-text search whenever query or options change
  useEffect(() => {
    if (!search.isOpen) return;

    const trimmed = search.query.trim();
    if (!trimmed) {
      setSearchResults(tab.id, [], false, 0);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchSearching(tab.id, true, 0);
      try {
        const matches = await pdfService.searchDocument(tab.id, doc, trimmed, {
          caseSensitive: search.caseSensitive,
          wholeWord: search.wholeWord,
          signal: controller.signal,
          onProgress: (p) => {
            if (!controller.signal.aborted) {
              setSearchSearching(tab.id, true, p);
            }
          },
        });
        if (!controller.signal.aborted) {
          setSearchResults(tab.id, matches, false, 1);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          console.error('PDF search failed:', err);
          setSearchSearching(tab.id, false, 0);
        }
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    search.isOpen,
    search.query,
    search.caseSensitive,
    search.wholeWord,
    tab.id,
    doc,
    setSearchResults,
    setSearchSearching,
  ]);

  // Keep active match scrolled into view inside the expanded results drawer
  useEffect(() => {
    if (resultsExpanded && activeResultRef.current) {
      activeResultRef.current.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [resultsExpanded, search.activeMatchIndex]);

  // Count distinct pages that have matches
  const matchedPageCount = useMemo(() => {
    const pages = new Set<number>();
    for (const m of search.matches) pages.add(m.pageNumber);
    return pages.size;
  }, [search.matches]);

  if (!search.isOpen) return null;

  const hasQuery = search.query.trim().length > 0;
  const totalMatches = search.matches.length;
  const activeIdx = search.activeMatchIndex;

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSearch(tab.id);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
        prevSearchMatch(tab.id);
      } else {
        nextSearchMatch(tab.id);
      }
    }
  };

  return (
    <div
      className="absolute top-3 right-4 z-40 w-[340px] max-w-[calc(100%-2rem)] bg-zinc-900/95 backdrop-blur-md border border-zinc-700/80 rounded-xl shadow-2xl text-zinc-100 select-none overflow-hidden"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Input Row */}
      <div className="flex items-center gap-1.5 px-2.5 py-2">
        <Search className="w-3.5 h-3.5 text-zinc-400 flex-shrink-0" />

        <input
          ref={inputRef}
          type="text"
          value={search.query}
          onChange={(e) => setSearchQuery(tab.id, e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Find in PDF..."
          aria-label="Search document text"
          className="flex-1 min-w-0 bg-transparent text-xs text-zinc-100 placeholder-zinc-500 outline-none select-text"
        />

        {/* Match Counter / Progress */}
        {hasQuery && (
          <div className="flex items-center gap-1 text-[11px] font-mono flex-shrink-0 pr-1">
            {search.isSearching ? (
              <span className="flex items-center gap-1 text-indigo-400">
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{Math.round(search.progress * 100)}%</span>
              </span>
            ) : totalMatches > 0 ? (
              <span className="text-zinc-300">
                {activeIdx + 1} / {totalMatches}
              </span>
            ) : (
              <span className="text-rose-400">0 / 0</span>
            )}
          </div>
        )}

        {/* Case Sensitive Toggle */}
        <button
          type="button"
          onClick={() => setSearchOptions(tab.id, { caseSensitive: !search.caseSensitive })}
          title="Match Case"
          className={`p-1 rounded transition-colors ${
            search.caseSensitive
              ? 'bg-indigo-600/25 text-indigo-300 border border-indigo-500/40'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 border border-transparent'
          }`}
        >
          <CaseSensitive className="w-3.5 h-3.5" />
        </button>

        {/* Whole Word Toggle */}
        <button
          type="button"
          onClick={() => setSearchOptions(tab.id, { wholeWord: !search.wholeWord })}
          title="Whole Word"
          className={`p-1 rounded transition-colors ${
            search.wholeWord
              ? 'bg-indigo-600/25 text-indigo-300 border border-indigo-500/40'
              : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 border border-transparent'
          }`}
        >
          <WholeWord className="w-3.5 h-3.5" />
        </button>

        <div className="h-4 w-[1px] bg-zinc-800 mx-0.5" />

        {/* Prev / Next */}
        <button
          type="button"
          onClick={() => prevSearchMatch(tab.id)}
          disabled={totalMatches === 0}
          title="Previous Match (Shift+Enter)"
          className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 transition-colors"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => nextSearchMatch(tab.id)}
          disabled={totalMatches === 0}
          title="Next Match (Enter)"
          className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 disabled:opacity-30 transition-colors"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>

        {/* Expand Results List */}
        {totalMatches > 0 && (
          <button
            type="button"
            onClick={() => setResultsExpanded((prev) => !prev)}
            title={resultsExpanded ? 'Hide results list' : 'Show all results'}
            className={`p-1 rounded transition-colors ${
              resultsExpanded
                ? 'bg-indigo-600/25 text-indigo-300'
                : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800'
            }`}
          >
            <List className="w-3.5 h-3.5" />
          </button>
        )}

        {/* Close */}
        <button
          type="button"
          onClick={() => closeSearch(tab.id)}
          title="Close Search (Esc)"
          className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Indexing Progress Bar */}
      {search.isSearching && (
        <div className="h-0.5 w-full bg-zinc-800 overflow-hidden">
          <div
            className="h-full bg-indigo-500 transition-all duration-150"
            style={{ width: `${Math.max(8, Math.round(search.progress * 100))}%` }}
          />
        </div>
      )}

      {/* Expandable Match Results Drawer */}
      {resultsExpanded && totalMatches > 0 && (
        <div className="border-t border-zinc-800 bg-zinc-950/90">
          <div className="px-3 py-1.5 flex items-center justify-between text-[10px] text-zinc-400 border-b border-zinc-800/80">
            <span>
              {totalMatches} {totalMatches === 1 ? 'match' : 'matches'} across {matchedPageCount}{' '}
              {matchedPageCount === 1 ? 'page' : 'pages'}
            </span>
            <span className="font-mono text-zinc-500">Enter / Shift+Enter</span>
          </div>

          <div className="max-h-72 overflow-y-auto p-1.5 space-y-1">
            {search.matches.map((match, idx) => {
              const isActive = idx === activeIdx;
              const before = match.snippet.slice(0, match.snippetMatchStart);
              const hit = match.snippet.slice(
                match.snippetMatchStart,
                match.snippetMatchStart + match.snippetMatchLength
              );
              const after = match.snippet.slice(
                match.snippetMatchStart + match.snippetMatchLength
              );

              return (
                <button
                  key={match.id}
                  ref={isActive ? activeResultRef : undefined}
                  type="button"
                  onClick={() => goToSearchMatch(tab.id, idx)}
                  className={`w-full text-left px-2.5 py-2 rounded-lg border transition-colors flex items-start justify-between gap-2 ${
                    isActive
                      ? 'bg-amber-500/15 border-amber-500/40 text-zinc-100'
                      : 'bg-zinc-900/50 border-zinc-800/70 hover:bg-zinc-900 hover:border-zinc-700 text-zinc-300'
                  }`}
                >
                  <span className="text-[11px] leading-relaxed line-clamp-2 break-words flex-1">
                    {before}
                    <mark className="bg-amber-400/35 text-amber-200 rounded px-0.5 font-medium">
                      {hit}
                    </mark>
                    {after}
                  </span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400 flex-shrink-0">
                    p.{match.pageNumber}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
