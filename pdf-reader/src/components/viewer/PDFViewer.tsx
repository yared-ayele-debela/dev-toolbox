import React, { useEffect, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { TabItem } from '../../types';
import { pdfService } from '../../services/pdfService';
import { useAppStore } from '../../store/useAppStore';
import { ContinuousViewer } from './ContinuousViewer';
import { SinglePageView } from './SinglePageView';
import { TwoPageView } from './TwoPageView';
import { PDFSidebar } from './PDFSidebar';
import { PDFSearchBar } from './PDFSearchBar';
import { Loader2 } from 'lucide-react';

interface PDFViewerProps {
  tab: TabItem;
}

export const PDFViewer: React.FC<PDFViewerProps> = ({ tab }) => {
  const [doc, setDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [loading, setLoading] = useState(true);
  const pdfSidebarOpen = useAppStore((s) => s.pdfSidebarOpen);
  const pdfToolMode = useAppStore((s) => s.pdfToolMode);
  const setPdfToolMode = useAppStore((s) => s.setPdfToolMode);

  useEffect(() => {
    let isMounted = true;
    setLoading(true);

    const load = async () => {
      try {
        let loadedDoc = pdfService.getDocument(tab.id);
        if (!loadedDoc && tab.fileData) {
          loadedDoc = await pdfService.loadDocument(tab.id, tab.fileData);
        }
        if (isMounted) {
          setDoc(loadedDoc || null);
          setLoading(false);
        }
      } catch (err) {
        console.error('Failed to load document for tab:', tab.id, err);
        if (isMounted) {
          setLoading(false);
        }
      }
    };

    load();

    return () => {
      isMounted = false;
    };
  }, [tab.id, tab.fileData]);

  if (loading || !doc) {
    return (
      <div className="flex-1 w-full h-full flex flex-col items-center justify-center bg-zinc-950 text-zinc-400 gap-3">
        <Loader2 className="w-8 h-8 animate-spin text-indigo-500" />
        <span className="text-sm font-medium">Preparing document...</span>
      </div>
    );
  }

  const renderViewport = () => {
    switch (tab.viewMode) {
      case 'single':
        return <SinglePageView tab={tab} doc={doc} />;
      case 'two-page':
        return <TwoPageView tab={tab} doc={doc} />;
      case 'continuous':
      default:
        return <ContinuousViewer tab={tab} doc={doc} />;
    }
  };

  return (
    <div className="flex-1 flex w-full h-full overflow-hidden relative bg-zinc-950">
      {pdfSidebarOpen && <PDFSidebar tab={tab} doc={doc} />}

      <div className="flex-1 flex flex-col overflow-hidden relative">
        {/* Floating Full-Text Search Bar */}
        <PDFSearchBar tab={tab} doc={doc} />

        {/* Subtle active tool mode banner when Highlight or Annotate mode is active */}
        {pdfToolMode !== 'select' && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1 rounded-full bg-zinc-900/95 border border-zinc-700/80 shadow-xl backdrop-blur-md text-[11px] text-zinc-200 select-none">
            <span className="w-2 h-2 rounded-full bg-indigo-400 animate-pulse" />
            <span>
              {pdfToolMode === 'highlight'
                ? 'Highlight mode — drag over text to highlight'
                : 'Annotation mode — click anywhere on a page to place a note'}
            </span>
            <button
              type="button"
              onClick={() => setPdfToolMode('select')}
              className="ml-1 px-1.5 py-0.5 rounded bg-zinc-800 hover:bg-zinc-700 text-[10px] text-zinc-300 font-medium transition-colors"
            >
              Esc
            </button>
          </div>
        )}

        {renderViewport()}
      </div>
    </div>
  );
};
