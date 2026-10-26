// Transforms real backend transaction + reconciliation data into a node-link graph
// for the Cash Flow Analysis transaction network view.
//
// IMPORTANT: this module only uses fields that genuinely exist in the backend output
// (msme/agent_document.py::parse_bank_csv and msme/agent_reconcile.py::investigate).
// It does not invent counterparty entities, circular-transfer detection, or any
// anomaly type the backend does not actually compute. See:
//   - BankTransaction: date, description, credit, debit, balance, row, document_id
//   - ClassifiedTransaction: + classification, classification_basis, evidence_status,
//     duplicate, matched_records
//   - ReconciliationFinding: finding, evidence_status, unexplained_amount, hypotheses,
//     risk_interpretation, next_action, input_source_refs

export interface GraphTransaction {
  id: string; // synthetic, stable within a session: `${document_id}:${row}`
  date: string;
  description: string;
  credit: number;
  debit: number;
  balance?: string;
  documentId: string;
  row: number;
  classification?: string;
  classificationBasis?: string;
  evidenceStatus?: string;
  duplicate: boolean;
  matchedRecords: string[];
  isUnexplained: boolean;
  anomalyReasons: string[]; // human-readable reasons this node is flagged, built only from real flags
}

export type AnomalyKind = 'duplicate' | 'unexplained' | 'none';

export interface GraphNodeData {
  [key: string]: unknown;
  transaction: GraphTransaction;
  anomaly: AnomalyKind;
}

export interface GraphEdgeData {
  id: string;
  source: string;
  target: string;
  kind: 'duplicate_pair' | 'same_classification_group';
  label?: string;
}

const toNumber = (value: string | undefined | null): number => {
  if (!value) return 0;
  const n = parseFloat(String(value).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
};

/**
 * Build graph transactions from whatever is available on the case:
 * prefers the reconciliation agent's classified transactions (richer — has
 * classification/duplicate/matched_records), falls back to raw per-document
 * transactions if reconciliation hasn't run yet.
 */
export function buildGraphTransactions(caseData: {
  documents?: Array<{ document_id: string; transactions?: any[] }>;
  reconciliation?: { transactions?: any[] };
}): GraphTransaction[] {
  const classified = caseData.reconciliation?.transactions;

  if (classified && classified.length > 0) {
    return classified.map((txn, idx) => {
      const duplicate = Boolean(txn.duplicate);
      const classification = txn.classification as string | undefined;
      const isUnexplained = classification === 'unexplained';
      const reasons: string[] = [];
      if (duplicate) reasons.push('Identical date, description and amount as an earlier transaction (possible duplicate entry).');
      if (isUnexplained) reasons.push('Narration suggests an unexplained/unmatched credit not tied to any recognized source.');

      return {
        id: `${txn.document_id || 'doc'}:${txn.row ?? idx}`,
        date: txn.date || '',
        description: txn.description || '',
        credit: toNumber(txn.credit),
        debit: toNumber(txn.debit),
        balance: txn.balance,
        documentId: txn.document_id || '',
        row: txn.row ?? idx,
        classification,
        classificationBasis: txn.classification_basis,
        evidenceStatus: txn.evidence_status,
        duplicate,
        matchedRecords: (txn.matched_records || []).filter((r: unknown): r is string => Boolean(r)),
        isUnexplained,
        anomalyReasons: reasons,
      };
    });
  }

  // Fallback: raw transactions, no classification available yet
  const docs = caseData.documents || [];
  const out: GraphTransaction[] = [];
  docs.forEach((doc) => {
    (doc.transactions || []).forEach((txn: any, idx: number) => {
      out.push({
        id: `${doc.document_id}:${txn.row ?? idx}`,
        date: txn.date || '',
        description: txn.description || '',
        credit: toNumber(txn.credit),
        debit: toNumber(txn.debit),
        balance: txn.balance,
        documentId: doc.document_id,
        row: txn.row ?? idx,
        duplicate: false,
        matchedRecords: [],
        isUnexplained: false,
        anomalyReasons: [],
      });
    });
  });
  return out;
}

export function classifyAnomaly(txn: GraphTransaction): AnomalyKind {
  if (txn.duplicate) return 'duplicate';
  if (txn.isUnexplained) return 'unexplained';
  return 'none';
}

/**
 * Build edges that are justifiable from real data only:
 *  - duplicate_pair: links a duplicate transaction back to the original it matches
 *    (same date + description + credit + debit tuple)
 *  - same_classification_group: lightweight chain linking consecutive transactions
 *    sharing a non-trivial classification (e.g. all "unexplained" or all
 *    "own_account_transfer"), so the graph visually groups related flows.
 */
export function buildGraphEdges(transactions: GraphTransaction[]): GraphEdgeData[] {
  const edges: GraphEdgeData[] = [];
  const identityToFirst = new Map<string, GraphTransaction>();

  // Pass 1: link duplicates to their original
  transactions.forEach((txn) => {
    const identity = `${txn.date}|${txn.description}|${txn.credit}|${txn.debit}`;
    if (!identityToFirst.has(identity)) {
      identityToFirst.set(identity, txn);
      return;
    }
    if (txn.duplicate) {
      const original = identityToFirst.get(identity)!;
      edges.push({
        id: `dup-${original.id}-${txn.id}`,
        source: original.id,
        target: txn.id,
        kind: 'duplicate_pair',
        label: 'duplicate of',
      });
    }
  });

  // Pass 2: chain same-classification transactions (skip trivial/common classes to avoid clutter)
  const groupable = new Set(['unexplained', 'own_account_transfer', 'loan_proceeds', 'refund', 'capital_injection', 'timing_difference']);
  const byClassification = new Map<string, GraphTransaction[]>();
  transactions.forEach((txn) => {
    if (txn.classification && groupable.has(txn.classification)) {
      const list = byClassification.get(txn.classification) || [];
      list.push(txn);
      byClassification.set(txn.classification, list);
    }
  });
  byClassification.forEach((list, classification) => {
    for (let i = 0; i < list.length - 1; i++) {
      edges.push({
        id: `grp-${classification}-${list[i].id}-${list[i + 1].id}`,
        source: list[i].id,
        target: list[i + 1].id,
        kind: 'same_classification_group',
        label: classification.replace(/_/g, ' '),
      });
    }
  });

  return edges;
}
