import { useState, useEffect, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import { ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Download, Info, ExternalLink } from 'lucide-react';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import EvidencePanel, { type Finding } from './EvidencePanel';
import { useFindings } from '../lib/useFindings';
import { API_BASE } from '../lib/config';

// Use local worker file from public folder
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

interface PDFCAMViewerProps {
  caseId: string;
  caseData: { business_name?: string } | null;
  // Called with true the moment a finding becomes selected, and false when
  // the panel returns to the findings list. The parent page uses this to
  // collapse the Live Commentary sidebar so the evidence panel has real
  // room instead of being squeezed against it.
  onFindingFocusChange?: (focused: boolean, findingId?: string) => void;
}

function authHeaders(): HeadersInit {
  return {
    'X-Officer-Id': 'officer-1',
    'X-Officer-Role': 'officer',
  };
}

export default function PDFCAMViewer({ caseId, caseData, onFindingFocusChange }: PDFCAMViewerProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.0);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');

  const { findings, loading: findingsLoading, error: findingsError } = useFindings(caseId);
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null);
  const [showEvidencePanel, setShowEvidencePanel] = useState(true);
  const pdfContentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const fetchPDF = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(`${API_BASE}/cases/${caseId}/cam/pdf`, { headers: authHeaders() });

        if (!response.ok) {
          throw new Error(`Failed to load PDF: ${response.statusText}`);
        }

        const blob = await response.blob();
        setPdfBlob(blob);
        setLoading(false);
      } catch (err) {
        console.error('PDF Fetch Error:', err);
        setError(err instanceof Error ? err.message : 'Failed to load PDF');
        setLoading(false);
      }
    };

    fetchPDF();
  }, [caseId]);

  useEffect(() => {
    onFindingFocusChange?.(selectedFinding != null, selectedFinding?.finding_id);
  }, [selectedFinding, onFindingFocusChange]);

  // The CAM PDF is a clean summary document with no in-document evidence
  // appendix or internal links (see utils/pdf_generator.py) — "See
  // Evidence" lives entirely in the panel on the right (and in the
  // financial metrics view via EvidenceButton), never inside the PDF
  // itself, so there is nothing to click-intercept on the PDF content.

  const onDocumentLoadSuccess = ({ numPages }: { numPages: number }) => {
    setNumPages(numPages);
    setLoading(false);
  };

  const onDocumentLoadError = (err: Error) => {
    console.error('PDF Load Error:', err);
    setError('Failed to load PDF');
    setLoading(false);
  };

  const changePage = (offset: number) => {
    setPageNumber((prevPageNumber) => {
      const newPage = prevPageNumber + offset;
      return Math.min(Math.max(1, newPage), numPages);
    });
  };

  const zoomIn = () => setScale((s) => Math.min(s + 0.2, 2.0));
  const zoomOut = () => setScale((s) => Math.max(s - 0.2, 0.5));

  const downloadPDF = () => {
    if (pdfBlob) {
      const url = URL.createObjectURL(pdfBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CAM_${caseData?.business_name || 'unknown'}_${caseId.substring(0, 8)}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }
  };

  return (
    <div className="flex gap-4 h-full min-h-[600px]">
      {/* PDF Viewer */}
      <div className="flex-1 flex flex-col">
        {/* Toolbar */}
        <div className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between rounded-t-lg">
          <div className="flex items-center gap-3">
            <h3 className="font-semibold text-gray-900">Credit Appraisal Memo (PDF)</h3>
            <span className="text-xs px-2 py-1 rounded bg-blue-100 text-blue-700">
              {findings.length} Explainable Findings
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => changePage(-1)}
              disabled={pageNumber <= 1}
              className="p-2 rounded hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
              title="Previous page"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-sm text-gray-600 min-w-[80px] text-center">
              {numPages > 0 ? `${pageNumber} / ${numPages}` : 'Loading...'}
            </span>
            <button
              onClick={() => changePage(1)}
              disabled={pageNumber >= numPages}
              className="p-2 rounded hover:bg-gray-100 disabled:opacity-30 disabled:cursor-not-allowed"
              title="Next page"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <div className="w-px h-6 bg-gray-300 mx-2" />
            <button onClick={zoomOut} className="p-2 rounded hover:bg-gray-100" title="Zoom out">
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-sm text-gray-600 min-w-[50px] text-center">
              {Math.round(scale * 100)}%
            </span>
            <button onClick={zoomIn} className="p-2 rounded hover:bg-gray-100" title="Zoom in">
              <ZoomIn className="w-4 h-4" />
            </button>
            <div className="w-px h-6 bg-gray-300 mx-2" />
            <button
              onClick={downloadPDF}
              className="px-3 py-2 rounded bg-blue-600 text-white hover:bg-blue-700 text-sm flex items-center gap-2"
            >
              <Download className="w-4 h-4" />
              Download
            </button>
          </div>
        </div>

        {/* The PDF itself is a clean summary memo with no evidence appendix.
            Full evidence for any highlighted figure is in the panel on the right. */}
        <div className="bg-blue-50 border-b border-blue-100 px-4 py-2 text-xs text-blue-800 flex items-center gap-2">
          <Info className="w-3.5 h-3.5 flex-shrink-0" />
          <span>
            This PDF is a clean summary memo. For the source document, page/row, extracted value, confidence,
            and any manual corrections behind a figure, use the Evidence panel on the right.
          </span>
        </div>

        {/* PDF Content */}
        <div ref={pdfContentRef} className="flex-1 overflow-auto bg-gray-100 p-4 rounded-b-lg">
          {loading && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center">
                <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-600 mx-auto mb-4"></div>
                <p className="text-gray-600">Loading PDF...</p>
              </div>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-center h-full">
              <div className="text-center text-red-600">
                <Info className="w-12 h-12 mx-auto mb-3 opacity-30" />
                <p>{error}</p>
              </div>
            </div>
          )}

          {!loading && !error && pdfBlob && (
            <div className="flex justify-center">
              <div className="bg-white shadow-lg">
                <Document
                  file={pdfBlob}
                  onLoadSuccess={onDocumentLoadSuccess}
                  onLoadError={onDocumentLoadError}
                  loading=""
                >
                  <Page
                    pageNumber={pageNumber}
                    scale={scale}
                    renderTextLayer={true}
                    renderAnnotationLayer={true}
                  />
                </Document>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Evidence side panel — a separate UI surface from the PDF/CAM, never
          appended into the document itself. */}
      {showEvidencePanel && (
        <EvidencePanel
          findings={findings}
          loading={findingsLoading}
          error={findingsError}
          selectedFinding={selectedFinding}
          onSelectFinding={setSelectedFinding}
          onClose={() => setShowEvidencePanel(false)}
        />
      )}

      {!showEvidencePanel && (
        <button
          onClick={() => setShowEvidencePanel(true)}
          className="fixed bottom-6 right-6 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 text-sm shadow-lg flex items-center gap-2"
        >
          <ExternalLink className="w-4 h-4" />
          Show Evidence Panel
        </button>
      )}
    </div>
  );
}
