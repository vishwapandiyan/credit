import { X, AlertTriangle, Sparkles, FileText, Link2, ShieldAlert } from 'lucide-react';
import type { GraphTransaction } from '../lib/transactionGraph';
import type { ReconciliationFinding } from '../pages/AgenticUnderwriting';

interface TransactionDetailPanelProps {
  transaction: GraphTransaction;
  finding?: ReconciliationFinding | null;
  llmAnalysis?: {
    llm_interpretation?: string;
    materiality_pct?: number;
    llm_used?: boolean;
  } | null;
  onClose: () => void;
}

const CLASSIFICATION_LABELS: Record<string, string> = {
  own_account_transfer: 'Own account transfer',
  loan_proceeds: 'Loan proceeds',
  refund: 'Refund',
  capital_injection: 'Capital injection',
  timing_difference: 'Timing difference',
  unexplained: 'Unexplained',
  operating_receipt: 'Operating receipt',
  operating_payment: 'Operating payment',
};

export default function TransactionDetailPanel({ transaction, finding, llmAnalysis, onClose }: TransactionDetailPanelProps) {
  const isAnomaly = transaction.duplicate || transaction.isUnexplained;
  const amount = transaction.credit > 0 ? transaction.credit : transaction.debit;
  const direction = transaction.credit > 0 ? 'Credit' : 'Debit';

  return (
    <div className="glass-card rounded-xl shadow-lg border border-border flex flex-col max-h-[640px]">
      {/* Header */}
      <div className={`px-4 py-3 rounded-t-xl flex items-center justify-between ${
        isAnomaly ? 'bg-destructive/10 border-b border-destructive/20' : 'bg-muted/40 border-b border-border'
      }`}>
        <div className="flex items-center gap-2">
          {isAnomaly ? (
            <AlertTriangle className="w-4 h-4 text-destructive" />
          ) : (
            <FileText className="w-4 h-4 text-primary" />
          )}
          <h3 className="text-sm font-semibold text-foreground">Transaction Details</h3>
        </div>
        <button onClick={onClose} className="p-1 rounded hover:bg-muted transition-colors" aria-label="Close panel">
          <X className="w-4 h-4 text-muted-foreground" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {/* Core transaction facts — exactly as parsed from the bank statement */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <div className="text-xs text-muted-foreground mb-0.5">Date</div>
            <div className="text-sm font-semibold text-foreground">{transaction.date || '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground mb-0.5">{direction} Amount</div>
            <div className={`text-sm font-semibold ${transaction.credit > 0 ? 'text-success' : 'text-foreground'}`}>
              ₹{amount.toLocaleString('en-IN')}
            </div>
          </div>
        </div>

        <div>
          <div className="text-xs text-muted-foreground mb-0.5">Description (bank narration)</div>
          <div className="text-sm text-foreground bg-muted/30 rounded-lg p-2 border border-border">
            {transaction.description || 'No description provided'}
          </div>
        </div>

        {transaction.balance && (
          <div>
            <div className="text-xs text-muted-foreground mb-0.5">Balance after transaction</div>
            <div className="text-sm font-medium text-foreground">₹{parseFloat(transaction.balance).toLocaleString('en-IN')}</div>
          </div>
        )}

        {/* Anomaly reason(s) — only real flags, never fabricated */}
        {isAnomaly && (
          <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3">
            <div className="flex items-center gap-2 mb-2">
              <ShieldAlert className="w-4 h-4 text-destructive" />
              <span className="text-xs font-semibold text-destructive uppercase tracking-wide">Why this was flagged</span>
            </div>
            <ul className="space-y-1.5">
              {transaction.anomalyReasons.map((reason, idx) => (
                <li key={idx} className="text-sm text-foreground flex items-start gap-1.5">
                  <span className="text-destructive mt-0.5">•</span>
                  <span>{reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Classification, as produced by the reconciliation agent */}
        {transaction.classification && (
          <div>
            <div className="text-xs text-muted-foreground mb-1">Classification</div>
            <div className="flex items-center gap-2">
              <span className="text-xs px-2 py-1 rounded-full bg-primary/10 text-primary font-medium border border-primary/20">
                {CLASSIFICATION_LABELS[transaction.classification] || transaction.classification}
              </span>
              {transaction.evidenceStatus && (
                <span className="text-xs px-2 py-1 rounded-full bg-muted text-muted-foreground border border-border">
                  {transaction.evidenceStatus}
                </span>
              )}
            </div>
            {transaction.classificationBasis && (
              <div className="text-xs text-muted-foreground mt-1.5 italic">
                Basis: {transaction.classificationBasis.replace(/_/g, ' ')}
              </div>
            )}
          </div>
        )}

        {/* Matched supporting records */}
        {transaction.matchedRecords.length > 0 && (
          <div>
            <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
              <Link2 className="w-3 h-3" /> Matched supporting records
            </div>
            <div className="flex flex-wrap gap-1.5">
              {transaction.matchedRecords.map((recordId) => (
                <span key={recordId} className="text-xs px-2 py-0.5 rounded bg-info/10 text-info border border-info/20 font-mono">
                  {recordId}
                </span>
              ))}
            </div>
          </div>
        )}

        {/* AI-generated summary — the reconciliation agent's own LLM analysis plus the
            finding it belongs to. This is real output already produced by the backend,
            not a fabricated explanation. */}
        {(finding || llmAnalysis) && (
          <div className="rounded-lg border border-primary/20 bg-primary/5 p-3">
            <div className="flex items-center gap-2 mb-2">
              <Sparkles className="w-4 h-4 text-primary" />
              <span className="text-xs font-semibold text-primary uppercase tracking-wide">AI Summary &amp; Next Steps</span>
            </div>

            {llmAnalysis?.llm_interpretation && (
              <p className="text-sm text-foreground mb-2">{llmAnalysis.llm_interpretation}</p>
            )}

            {finding && (
              <div className="space-y-2 mt-2 pt-2 border-t border-primary/10">
                <div>
                  <div className="text-xs text-muted-foreground">Related finding</div>
                  <div className="text-sm text-foreground font-medium">{finding.finding}</div>
                </div>
                {finding.risk_interpretation && (
                  <div>
                    <div className="text-xs text-muted-foreground">Risk interpretation</div>
                    <div className="text-sm text-foreground">{finding.risk_interpretation}</div>
                  </div>
                )}
                {finding.next_action && (
                  <div>
                    <div className="text-xs text-muted-foreground">What the officer should investigate next</div>
                    <div className="text-sm font-medium text-foreground">{finding.next_action}</div>
                  </div>
                )}
                {finding.unexplained_amount && parseFloat(finding.unexplained_amount) > 0 && (
                  <div>
                    <div className="text-xs text-muted-foreground">Unexplained amount (case-level)</div>
                    <div className="text-sm font-semibold text-destructive">
                      ₹{parseFloat(finding.unexplained_amount).toLocaleString('en-IN')}
                    </div>
                  </div>
                )}
              </div>
            )}

            {llmAnalysis?.llm_used === false && (
              <div className="text-xs text-muted-foreground mt-2 italic">
                AI interpretation unavailable for this analysis run — showing rule-based findings only.
              </div>
            )}
          </div>
        )}

        {!isAnomaly && !finding && (
          <div className="text-sm text-muted-foreground text-center py-2">
            No anomaly detected on this transaction.
          </div>
        )}
      </div>
    </div>
  );
}
