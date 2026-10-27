import { useState, useEffect, useRef } from 'react';
import { Document, Page, pdfjs } from 'react-pdf';
import {
  ChevronLeft, ChevronRight, ZoomIn, ZoomOut, Download, Info, X, Database,
  Calculator, FileText, BookOpen, AlertTriangle, ArrowLeft, ExternalLink,
} from 'lucide-react';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';

// Use local worker file from public folder
pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

// Matches the shape returned by GET /cases/{case_id}/cam/findings, built by
// msme/cam_explainability.py::build_explainable_findings(). This is the same
// data source the PDF's Evidence & Calculations Appendix renders from, keyed
// by the same finding_id, so the panel and the PDF never disagree.
interface FindingEvidence {
  field_id: string;
  document_name: string;
  document_type: string;
  value: string | number | null;
  page: number | null;
  row: number | null;
  method: string | null;
}

interface FindingPolicyConnection {
  rule_id: string;
  description: string;
  operator: string;
  threshold: string;
  severity: string;
}

interface Finding {
  finding_id: string;
  category: 'financial_metric' | 'policy_check' | 'reconciliation' | 'cashflow';
  label: string;
  finding: string;
  evidence: FindingEvidence[];
  calculation: {
    formula_id: string | null;
    formula_text: string;
    inputs: Record<string, any>;
    value: string | number | null;
    unit: string;
    status: string | null;
  };
  derivation: string[];
  interpretation: string;
  policy_connection: FindingPolicyConnection | null;
  limitations: string[];
  next_action?: string;
}

interface PDFCAMViewerProps {
  caseId: string;
  caseData: any;
  // Called with true the moment a finding becomes selected (whether from
  // clicking a link inside the rendered PDF or from the list), and false
  // when the panel returns to the findings list. The parent page uses this
  // to collapse the Live Commentary sidebar so the evidence panel has real
  // room instead of being squeezed against it. Optional findingId parameter
  // passed when a specific finding is focused to enable metric blinking.
  onFindingFocusChange?: (focused: boolean, findingId?: string) => void;
}

const CATEGORY_ICON: Record<string, any> = {
  financial_metric: Calculator,
  policy_check: BookOpen,
  reconciliation: Database,
  cashflow: Calculator,
};

const CATEGORY_LABEL: Record<string, string> = {
  financial_metric: 'Financial metric',
  policy_check: 'Policy check',
  reconciliation: 'Reconciliation',
  cashflow: 'Cash flow',
};

function statusBadgeClass(status: string | null | undefined): string {
  if (status === 'verified' || status === 'pass') return 'bg-green-100 text-green-700';
  if (status === 'provisional' || status === 'warning' || status === 'missing') return 'bg-yellow-100 text-yellow-700';
  if (status === 'not_computable' || status === 'fail' || status === 'exception') return 'bg-red-100 text-red-700';
  return 'bg-gray-100 text-gray-600';
}

export default function PDFCAMViewer({ caseId, caseData, onFindingFocusChange }: PDFCAMViewerProps) {
  const [numPages, setNumPages] = useState<number>(0);
  const [pageNumber, setPageNumber] = useState<number>(1);
  const [scale, setScale] = useState<number>(1.0);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>('');

  const [findings, setFindings] = useState<Finding[]>([]);
  const [findingsLoading, setFindingsLoading] = useState(true);
  const [findingsError, setFindingsError] = useState<string>('');
  const [selectedFinding, setSelectedFinding] = useState<Finding | null>(null);
  const [showEvidencePanel, setShowEvidencePanel] = useState(true);
  // Briefly true right after a finding is selected from a PDF in-document
  // link, so the matching list item can "blink" to draw the eye to it.
  const [blinkFindingId, setBlinkFindingId] = useState<string | null>(null);
  const pdfContentRef = useRef<HTMLDivElement>(null);

  const authHeaders = (): HeadersInit => {
    const token = sessionStorage.getItem('desk_token');
    return {
      'X-Desk-Token': token || '',
      'X-Officer-Id': 'officer-1',
      'X-Officer-Role': 'officer',
    };
  };

  useEffect(() => {
    const fetchPDF = async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(
          `${import.meta.env.VITE_API_URL || 'http://localhost:8000'}/cases/${caseId}/cam/pdf`,
          { headers: authHeaders(), credentials: 'include' }
        );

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
    const fetchFindings = async () => {
      setFindingsLoading(true);
      setFindingsError('');
      try {
        const response = await fetch(
          `${import.meta.env.VITE_API_URL || 'http://localhost:8000'}/cases/${caseId}/cam/findings`,
          { headers: authHeaders(), credentials: 'include' }
        );
        if (!response.ok) {
          throw new Error(`Failed to load findings: ${response.statusText}`);
        }
        const data = await response.json();
        setFindings(data.findings || []);
      } catch (err) {
        console.error('Findings Fetch Error:', err);
        setFindingsError(err instanceof Error ? err.message : 'Failed to load explanations');
      } finally {
        setFindingsLoading(false);
      }
    };

    fetchFindings();
  }, [caseId]);

  useEffect(() => {
    onFindingFocusChange?.(selectedFinding != null, selectedFinding?.finding_id);
  }, [selectedFinding, onFindingFocusChange]);

  // Intercept clicks on the PDF's own internal links ("See calculation &
  // evidence →", rendered by react-pdf's annotation layer as real <a
  // href="#finding_id"> elements). By default PDF.js would just scroll the
  // embedded PDF to its own appendix page; here we also select the matching
  // finding in the side panel and flag it to blink, so clicking that link
  // actually opens its explanation instead of only moving the PDF page.
  useEffect(() => {
    const container = pdfContentRef.current;
    if (!container) return;

    const handleClick = (event: MouseEvent) => {
      const target = (event.target as HTMLElement)?.closest('a[href^="#"]');
      if (!target) return;
      const href = target.getAttribute('href') || '';
      const findingId = href.slice(1);
      const match = findings.find((f) => f.finding_id === findingId);
      if (!match) return;
      // Replace PDF.js's default behaviour (jump to the appendix page inside
      // the embedded PDF) with opening the explanation in the side panel —
      // that's the actual useful destination, not another page of the PDF.
      event.preventDefault();
      event.stopPropagation();
      setShowEvidencePanel(true);
      setSelectedFinding(match);
      setBlinkFindingId(findingId);
      window.setTimeout(() => setBlinkFindingId(null), 2800);
    };

    container.addEventListener('click', handleClick, true);
    return () => container.removeEventListener('click', handleClick, true);
  }, [findings]);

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

        {/* Fallback notice: not every PDF viewer supports internal links */}
        <div className="bg-blue-50 border-b border-blue-100 px-4 py-2 text-xs text-blue-800 flex items-center gap-2">
          <Info className="w-3.5 h-3.5 flex-shrink-0" />
          <span>
            Highlighted findings in this PDF are clickable internal links (jump to the evidence appendix at the
            end of the document). If your PDF viewer doesn't support internal links, use the panel on the right
            for the same explanations.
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

      {/* Explanation Panel */}
      {showEvidencePanel && (
        <div className="w-96 flex flex-col">
          <div className="bg-white rounded-lg shadow-sm border border-gray-200 flex-1 flex flex-col min-h-0">
            <div className="p-4 border-b border-gray-200 bg-gray-50 flex items-center justify-between flex-shrink-0">
              <h3 className="font-semibold flex items-center gap-2 text-gray-900">
                {selectedFinding ? (
                  <>
                    <button
                      onClick={() => setSelectedFinding(null)}
                      className="text-gray-400 hover:text-gray-700"
                      title="Back to list"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    Explanation
                  </>
                ) : (
                  <>
                    <Info className="w-4 h-4" />
                    Evidence & Calculations
                  </>
                )}
              </h3>
              <button onClick={() => setShowEvidencePanel(false)} className="text-gray-400 hover:text-gray-600">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {findingsLoading && (
                <div className="text-center py-8 text-gray-500">
                  <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-3" />
                  <p className="text-sm">Loading explanations...</p>
                </div>
              )}

              {!findingsLoading && findingsError && (
                <div className="text-center py-8 text-red-600">
                  <AlertTriangle className="w-10 h-10 mx-auto mb-3 opacity-40" />
                  <p className="text-sm">{findingsError}</p>
                </div>
              )}

              {!findingsLoading && !findingsError && findings.length === 0 && (
                <div className="text-center py-8 text-gray-500">
                  <Info className="w-12 h-12 mx-auto mb-3 opacity-20" />
                  <p className="text-sm">No explainable findings available yet</p>
                </div>
              )}

              {!findingsLoading && !findingsError && findings.length > 0 && !selectedFinding && (
                <div className="space-y-3">
                  {findings.map((finding) => {
                    const Icon = CATEGORY_ICON[finding.category] || Calculator;
                    return (
                      <div
                        key={finding.finding_id}
                        className={`p-3 rounded-lg border border-gray-200 bg-gray-50 hover:bg-blue-50 transition-colors cursor-pointer ${
                          blinkFindingId === finding.finding_id ? 'animate-highlight-blink' : ''
                        }`}
                        onClick={() => setSelectedFinding(finding)}
                      >
                        <div className="flex items-start gap-2 mb-2">
                          <div className="p-1.5 rounded bg-blue-100 text-blue-600">
                            <Icon className="w-4 h-4" />
                          </div>
                          <div className="flex-1">
                            <div className="font-medium text-sm text-gray-900">{finding.label}</div>
                            <div className="text-xs text-gray-500 mt-1">
                              {CATEGORY_LABEL[finding.category] || finding.category}
                            </div>
                          </div>
                          {finding.calculation.status && (
                            <span className={`text-xs px-2 py-0.5 rounded font-medium ${statusBadgeClass(finding.calculation.status)}`}>
                              {finding.calculation.status}
                            </span>
                          )}
                        </div>
                        <div className="mt-2 text-sm font-mono font-medium text-gray-900">{finding.finding}</div>
                      </div>
                    );
                  })}
                </div>
              )}

              {selectedFinding && (
                <div className="space-y-4">
                  <div
                    className={`rounded-lg -m-1 p-1 ${
                      blinkFindingId === selectedFinding.finding_id ? 'animate-highlight-blink' : ''
                    }`}
                  >
                    <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Finding</div>
                    <div className="text-sm text-gray-900">{selectedFinding.finding}</div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                      <FileText className="w-3 h-3" /> Source evidence
                    </div>
                    {selectedFinding.evidence.length === 0 ? (
                      <div className="text-sm text-gray-500 italic">No resolvable source document reference was recorded.</div>
                    ) : (
                      <ul className="space-y-1.5">
                        {selectedFinding.evidence.map((ev) => (
                          <li key={ev.field_id} className="text-sm text-gray-800 bg-gray-50 border border-gray-200 rounded px-2 py-1.5">
                            <span className="font-medium">{ev.document_name}</span>
                            <span className="text-xs text-gray-500"> [{ev.document_type}]</span>
                            {(ev.page != null || ev.row != null) && (
                              <span className="text-xs text-gray-500">
                                {' '}({[ev.page != null ? `page ${ev.page}` : null, ev.row != null ? `row ${ev.row}` : null].filter(Boolean).join(', ')})
                              </span>
                            )}
                            {ev.value != null && (
                              <div className="text-xs text-gray-600 mt-0.5">Extracted value: <span className="font-mono">{String(ev.value)}</span></div>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                      <Calculator className="w-3 h-3" /> Calculation
                    </div>
                    <div className="text-sm font-mono bg-gray-900 text-green-300 rounded px-2 py-1.5">
                      {selectedFinding.calculation.formula_text}
                    </div>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Derivation</div>
                    <ol className="space-y-1 list-decimal list-inside">
                      {selectedFinding.derivation.map((step, idx) => (
                        <li key={idx} className="text-sm text-gray-800">{step}</li>
                      ))}
                    </ol>
                  </div>

                  <div>
                    <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Interpretation</div>
                    <div className="text-sm text-gray-800">{selectedFinding.interpretation}</div>
                  </div>

                  {selectedFinding.policy_connection && (
                    <div>
                      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                        <BookOpen className="w-3 h-3" /> Policy connection
                      </div>
                      <div className="text-sm text-gray-800 bg-blue-50 border border-blue-100 rounded px-2 py-1.5">
                        <span className="font-medium">{selectedFinding.policy_connection.rule_id}</span>:{' '}
                        {selectedFinding.policy_connection.description}
                        <div className="text-xs text-gray-600 mt-1">
                          Threshold {selectedFinding.policy_connection.operator} {selectedFinding.policy_connection.threshold}
                          {' '}&middot; Severity: {selectedFinding.policy_connection.severity}
                        </div>
                      </div>
                    </div>
                  )}

                  {selectedFinding.next_action && (
                    <div>
                      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1">Next action</div>
                      <div className="text-sm text-gray-800">{selectedFinding.next_action}</div>
                    </div>
                  )}

                  {selectedFinding.limitations.length > 0 && (
                    <div>
                      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wide mb-1 flex items-center gap-1">
                        <AlertTriangle className="w-3 h-3" /> Limitations
                      </div>
                      <ul className="space-y-1">
                        {selectedFinding.limitations.map((item, idx) => (
                          <li key={idx} className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded px-2 py-1">
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <button
                    onClick={() => setSelectedFinding(null)}
                    className="w-full mt-2 px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center justify-center gap-2"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back to all findings
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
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
