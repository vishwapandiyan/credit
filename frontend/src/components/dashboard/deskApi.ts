import { API_BASE } from '../../lib/config';

// ---------------------------------------------------------------------------
// Shared officer-desk API helpers.
//
// The desk's access control is the X-Officer-Id / X-Officer-Role headers that
// msme/desk_auth.py's officer_from_request() reads, with an optional bearer
// token taking precedence when one has been issued by /desk/login. These
// helpers were previously copy-pasted into every dashboard section; keeping
// them in one place means the header contract only has to change once.
// ---------------------------------------------------------------------------

// Identity and auth live in lib/deskAuth so the copilot client and the case
// page share exactly one definition of who the session acts as.
export {
  OFFICER_ROLE,
  currentOfficerId,
  deskAuthHeaders,
  deskTokenClaims,
  deskToken,
  setDeskToken,
  rememberOfficerId,
} from '../../lib/deskAuth';

import { deskAuthHeaders, deskJsonHeaders } from '../../lib/deskAuth';

/** Auth headers plus JSON Content-Type, for normal JSON request bodies. */
export const deskHeaders = deskJsonHeaders;

/**
 * Error from a desk API call, carrying the backend's `detail` unchanged.
 *
 * FastAPI validation handlers return `detail` as an array of field errors, not
 * a string. The previous implementation collapsed anything non-string to
 * `response.statusText`, so a 422 listing exactly which thresholds were out of
 * range surfaced to the user as "Unprocessable Entity". Callers that only want
 * a sentence still read `.message`; callers that can mark individual fields
 * read `.detail`.
 */
export class DeskApiError extends Error {
  readonly status: number;
  readonly detail: unknown;

  constructor(message: string, status: number, detail: unknown) {
    super(message);
    this.name = 'DeskApiError';
    this.status = status;
    this.detail = detail;
  }
}

/** JSON fetch that surfaces the backend's `detail` on failure. */
export async function deskFetch<T = unknown>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: deskHeaders((options.headers as Record<string, string>) || {}),
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const detail = (body as { detail?: unknown }).detail;
    const message = typeof detail === 'string'
      ? detail
      : Array.isArray(detail) && typeof detail[0]?.message === 'string'
        ? String(detail[0].message)
        : response.statusText;
    throw new DeskApiError(message, response.status, detail);
  }
  return body as T;
}

/**
 * Multipart upload. Deliberately does NOT set Content-Type so the browser can
 * add the multipart boundary itself — setting it manually breaks FastAPI's
 * `files: list[UploadFile] = File(...)` parsing.
 */
export async function deskUpload<T = unknown>(path: string, files: FileList | File[]): Promise<T> {
  const form = new FormData();
  Array.from(files).forEach((file) => form.append('files', file));

  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: deskAuthHeaders(),
    body: form,
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    const detail = (body as { detail?: unknown }).detail;
    throw new Error(typeof detail === 'string' ? detail : response.statusText);
  }
  return body as T;
}

// --- Shared case types -----------------------------------------------------

export interface CaseDecision {
  decision: 'approve' | 'reject' | 'further_review';
  conditions?: string;
  reason?: string;
  sanctioned_amount?: number | null;
  officer_id?: string;
  at?: string;
}

export interface CaseSummary {
  case_id: string;
  business_name: string;
  business_identifier?: string;
  status: string;
  requested_amount: string;
  tenure_months?: number;
  facility_type?: string;
  policy_version?: string;
  created_at?: string;
  updated_at?: string;
  decision?: CaseDecision | null;
}

export async function listCases(): Promise<CaseSummary[]> {
  const data = await deskFetch<CaseSummary[] | { cases: CaseSummary[] }>('/cases');
  return Array.isArray(data) ? data : data.cases || [];
}

// --- Shared formatters -----------------------------------------------------

export function rupees(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

/**
 * Short rupee form for summary figures: ₹1.58 Cr rather than ₹1,58,00,000.
 * Officers read portfolio totals in lakh and crore, and the full grouping is
 * unscannable at a glance. Exact figures stay in the tables.
 */
export function shortRupees(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return String(value);
  if (amount === 0) return '₹0';

  const crore = 10_000_000;
  const lakh = 100_000;
  const trim = (n: number) => String(Number(n.toFixed(n < 10 ? 2 : 1)));

  if (Math.abs(amount) >= crore) return `₹${trim(amount / crore)} Cr`;
  if (Math.abs(amount) >= lakh) return `₹${trim(amount / lakh)} L`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(amount);
}

/** Compact age of a timestamp, for "how long has this been sitting". */
export function ageLabel(dateString?: string): string {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  const hours = (Date.now() - date.getTime()) / 3_600_000;
  if (hours < 1) return 'under an hour';
  if (hours < 24) return `${Math.floor(hours)}h`;
  const days = Math.floor(hours / 24);
  return `${days}d`;
}

export function formatDate(dateString?: string): string {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', { year: 'numeric', month: 'short', day: 'numeric' });
}

export function timeAgo(dateString?: string): string {
  if (!dateString) return '—';
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return '—';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMs / 3600000);
  const diffDays = Math.floor(diffMs / 86400000);

  if (diffMins < 1) return 'Just now';
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' });
}

// --- Status presentation ---------------------------------------------------

export interface StatusPresentation {
  label: string;
  bg: string;
  text: string;
}

/**
 * Single source of truth for how a case status (or recorded decision outcome)
 * is presented. When a decision exists the badge shows the actual outcome
 * rather than the generic "decision_recorded" status string.
 */
export function statusPresentation(status: string, decision?: CaseDecision | null): StatusPresentation {
  if (status === 'decision_recorded' && decision?.decision) {
    const outcomes: Record<string, StatusPresentation> = {
      approve: { label: 'Approved', bg: 'bg-success/10 border-success/20', text: 'text-success' },
      reject: { label: 'Rejected', bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive' },
      further_review: { label: 'Further review', bg: 'bg-warning/10 border-warning/20', text: 'text-warning' },
    };
    const found = outcomes[decision.decision];
    if (found) return found;
  }

  // The complete case-level status vocabulary, with the site that assigns
  // each one. Note these are CASE statuses: msme/pipeline_status.py only
  // writes per-STAGE statuses inside case.pipeline.stages[].status, which is
  // a different set ({complete, waiting, blocked, in_progress}).
  //   intake                  msme/store.py          (create)
  //   extracting              msme/agent_document.py (ingest_path)
  //   needs_documents         msme/orchestrator.py
  //   analyzing_with_warnings msme/orchestrator.py   (partial coverage)
  //   analysis_failed         msme/orchestrator.py
  //   policy_blocked          msme/orchestrator.py
  //   ready_for_review        msme/orchestrator.py
  //   decision_recorded       api/routers/cases.py   (record_decision)
  const map: Record<string, StatusPresentation> = {
    intake: { label: 'Intake', bg: 'bg-muted border-border', text: 'text-muted-foreground' },
    extracting: { label: 'Reading documents', bg: 'bg-info/10 border-info/20', text: 'text-info' },
    ready_for_review: { label: 'Ready for review', bg: 'bg-success/10 border-success/20', text: 'text-success' },
    needs_documents: { label: 'Needs documents', bg: 'bg-warning/10 border-warning/20', text: 'text-warning' },
    // Set only when coverage is partial but usable, so the label says what it
    // actually means rather than the vaguer "Analyzing".
    analyzing_with_warnings: { label: 'Analyzed with warnings', bg: 'bg-warning/10 border-warning/20', text: 'text-warning' },
    analysis_failed: { label: 'Analysis failed', bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive' },
    policy_blocked: { label: 'Policy blocked', bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive' },
    decision_recorded: { label: 'Decision recorded', bg: 'bg-success/10 border-success/20', text: 'text-success' },
  };

  return (
    map[status] || {
      label: status.replace(/_/g, ' '),
      bg: 'bg-muted border-border',
      text: 'text-muted-foreground',
    }
  );
}

/** Human-readable workflow stage for a status. */
export function stageLabel(status: string): string {
  const stages: Record<string, string> = {
    intake: 'Intake',
    extracting: 'Extraction',
    needs_documents: 'Document collection',
    analyzing_with_warnings: 'Analysis',
    ready_for_review: 'Officer review',
    analysis_failed: 'Analysis',
    policy_blocked: 'Policy check',
    decision_recorded: 'Completed',
  };
  // An unknown status must not be labelled "Intake" — that actively misreports
  // where the case is. Say plainly that the stage is unrecognised instead.
  return stages[status] || 'Unknown';
}

// ---------------------------------------------------------------------------
// Case status groupings. Defined once here because Home, Analytics and Case
// Management must agree on what "awaiting documents" or "in progress" means —
// three divergent copies is how a card silently ends up reading 0 forever.
// ---------------------------------------------------------------------------

/** Nothing can progress until the officer supplies documents. */
export const AWAITING_DOCUMENTS = ['intake', 'needs_documents'];

/**
 * The backend is actively working the case. `extracting` is the status that is
 * genuinely observable during an upload; `analyzing_with_warnings` is set only
 * for partial-but-usable coverage and is overwritten by `ready_for_review`
 * later in the same analyze_case() call, so keying "in progress" on it alone
 * made the card read 0 almost always.
 */
export const IN_PROGRESS = ['extracting', 'analyzing_with_warnings'];

/** Terminal failure states that need officer intervention. */
export const BLOCKED = ['analysis_failed', 'policy_blocked'];

/** Analysis finished and is waiting on a human decision. */
export const AWAITING_DECISION = ['ready_for_review'];

/** A decision has been recorded; the case is closed. */
export const COMPLETED = ['decision_recorded'];

/** The officer, not the pipeline, is the blocker. */
export const NEEDS_OFFICER = [...AWAITING_DOCUMENTS, ...BLOCKED];
