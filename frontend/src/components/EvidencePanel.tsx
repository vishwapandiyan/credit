import {
  Info, X, Database, Calculator, FileText, BookOpen, AlertTriangle,
  ArrowLeft, History,
} from 'lucide-react';

// Matches the shape returned by GET /cases/{case_id}/cam/findings, built by
// msme/cam_explainability.py::build_explainable_findings(). This is the
// single source of truth for "evidence" shown anywhere in the app — the
// same data backs both this panel and the (now appendix-free) CAM PDF's
// highlighted figures, keyed by the same finding_id.
export interface FindingCorrection {
  at: string;
  actor: string;
  previous_value: string | null;
  reason: string;
}

export interface FindingEvidence {
  field_id: string;
  document_name: string;
  document_type: string;
  value: string | number | null;
  page: number | null;
  row: number | null;
  method: string | null;
  confidence: number | string | null;
  original_value: string | number | null;
  corrected: boolean;
  corrections: FindingCorrection[];
}

export interface FindingPolicyConnection {
  rule_id: string;
  description: string;
  operator: string;
  threshold: string;
  severity: string;
}

export interface Finding {
  finding_id: string;
  category: 'financial_metric' | 'policy_check' | 'reconciliation' | 'cashflow';
  label: string;
  finding: string;
  evidence: FindingEvidence[];
  calculation: {
    formula_id: string | null;
    formula_text: string;
    inputs: Record<string, unknown>;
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

const CATEGORY_ICON: Record<string, typeof Calculator> = {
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

function formatConfidence(confidence: number | string | null | undefined): string | null {
  if (confidence === null || confidence === undefined || confidence === '') return null;
  const num = typeof confidence === 'number' ? confidence : parseFloat(String(confidence));
  if (Number.isNaN(num)) return String(confidence);
  // Confidence is stored as a 0-1 fraction by the extraction agents.
  const pct = num <= 1 ? num * 100 : num;
  return `${pct.toFixed(0)}%`;
}

/**
 * A small inline "See Evidence" affordance for use next to any financial
 * figure in the UI. Opens the matching finding in a separate side panel —
 * it never navigates anywhere inside a PDF or the CAM document itself.
 */
export function EvidenceButton({
  findingId,
  findings,
  onOpen,
  disabled,
}: {
  findingId: string;
  findings: Finding[];
  onOpen: (finding: Finding) => void;
  disabled?: boolean;
}) {
  const match = findings.find((f) => f.finding_id === findingId);
  if (!match) return null;
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(match);
      }}
      className="inline-flex items-center gap-1 text-[11px] font-medium text-primary hover:text-primary/80 hover:underline disabled:opacity-40 disabled:cursor-not-allowed"
      title="See the source document, page/row, extracted value, and confidence behind this figure"
    >
      <Info className="w-3 h-3" /> See Evidence
    </button>
  );
}

/**
 * The evidence side panel itself: list view (if no finding selected) or
 * detail view for one finding, including manual-correction history where
 * available. Rendered as a fixed overlay panel so it is always a distinct
 * UI surface from the CAM document — never appended to it.
 */
export default function EvidencePanel({
  findings,
  loading,
  error,
  selectedFinding,
  onSelectFinding,
  onClose,
  blinkFindingId,
}: {
  findings: Finding[];
  loading: boolean;
  error: string;
  selectedFinding: Finding | null;
  onSelectFinding: (finding: Finding | null) => void;
  onClose: () => void;
  blinkFindingId?: string | null;
}) {
  return (
    <div className="w-96 flex flex-col h-full">
      <div className="bg-white rounded-lg shadow-sm border border-gray-200 flex-1 flex flex-col min-h-0">
        <div className="p-4 border-b border-gray-200 bg-gray-50 flex items-center justify-between flex-shrink-0">
          <h3 className="font-semibold flex items-center gap-2 text-gray-900">
            {selectedFinding ? (
              <>
                <button onClick={() => onSelectFinding(null)} className="text-gray-400 hover:text-gray-700" title="Back to list">
                  <ArrowLeft className="w-4 h-4" />
                </button>
                Evidence
              </>
            ) : (
              <>
                <Info className="w-4 h-4" />
                Evidence &amp; Calculations
              </>
            )}
          </h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading && (
            <div className="text-center py-8 text-gray-500">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-3" />
              <p className="text-sm">Loading evidence...</p>
            </div>
          )}

          {!loading && error && (
            <div className="text-center py-8 text-red-600">
              <AlertTriangle className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p className="text-sm">{error}</p>
            </div>
          )}

          {!loading && !error && findings.length === 0 && (
            <div className="text-center py-8 text-gray-500">
              <Info className="w-12 h-12 mx-auto mb-3 opacity-20" />
              <p className="text-sm">No explainable findings available yet</p>
            </div>
          )}

          {!loading && !error && findings.length > 0 && !selectedFinding && (
            <div className="space-y-3">
              {findings.map((finding) => {
                const Icon = CATEGORY_ICON[finding.category] || Calculator;
                return (
                  <div
                    key={finding.finding_id}
                    className={`p-3 rounded-lg border border-gray-200 bg-gray-50 hover:bg-blue-50 transition-colors cursor-pointer ${
                      blinkFindingId === finding.finding_id ? 'animate-highlight-blink' : ''
                    }`}
                    onClick={() => onSelectFinding(finding)}
                  >
                    <div className="flex items-start gap-2 mb-2">
                      <div className="p-1.5 rounded bg-blue-100 text-blue-600">
                        <Icon className="w-4 h-4" />
                      </div>
                      <div className="flex-1">
                        <div className="font-medium text-sm text-gray-900">{finding.label}</div>
                        <div className="text-xs text-gray-500 mt-1">{CATEGORY_LABEL[finding.category] || finding.category}</div>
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
              <div className={`rounded-lg -m-1 p-1 ${blinkFindingId === selectedFinding.finding_id ? 'animate-highlight-blink' : ''}`}>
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
                  <ul className="space-y-2">
                    {selectedFinding.evidence.map((ev) => {
                      const confidenceText = formatConfidence(ev.confidence);
                      return (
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
                          {confidenceText && (
                            <div className="text-xs text-gray-600 mt-0.5">Confidence: <span className="font-mono">{confidenceText}</span></div>
                          )}
                          {ev.method && (
                            <div className="text-xs text-gray-500 mt-0.5">Method: {ev.method}</div>
                          )}
                          {ev.corrected && (
                            <div className="mt-1.5 pt-1.5 border-t border-amber-200 bg-amber-50 -mx-2 -mb-1.5 px-2 pb-1.5 rounded-b">
                              <div className="text-xs font-semibold text-amber-800 flex items-center gap-1">
                                <History className="w-3 h-3" /> Manually corrected
                              </div>
                              <div className="text-xs text-amber-900 mt-0.5">
                                Original extracted value: <span className="font-mono">{String(ev.original_value ?? 'unknown')}</span>
                              </div>
                              {ev.corrections.map((c, idx) => (
                                <div key={idx} className="text-[11px] text-amber-800 mt-0.5">
                                  {c.at ? new Date(c.at).toLocaleString() : ''} by {c.actor || 'officer'}
                                  {c.previous_value != null && <> — changed from <span className="font-mono">{String(c.previous_value)}</span></>}
                                  {c.reason && <> ({c.reason})</>}
                                </div>
                              ))}
                            </div>
                          )}
                        </li>
                      );
                    })}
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
                    <span className="font-medium">{selectedFinding.policy_connection.rule_id}</span>: {selectedFinding.policy_connection.description}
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
                      <li key={idx} className="text-sm text-amber-800 bg-amber-50 border border-amber-100 rounded px-2 py-1">{item}</li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                onClick={() => onSelectFinding(null)}
                className="w-full mt-2 px-3 py-2 text-sm font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-lg flex items-center justify-center gap-2"
              >
                <ArrowLeft className="w-4 h-4" /> Back to all findings
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
