import { CheckCircle2, AlertTriangle, Clock, MinusCircle } from 'lucide-react';

// ---------------------------------------------------------------------------
// The band at the top of a stage panel.
//
// Every stage used to open with the same four application fields — business
// name, amount, purpose, tenure — repeated eight times over, which pushed
// each agent's actual finding below the fold. The application facts belong on
// the application step and in the page header; a stage panel should lead with
// what THAT step concluded.
//
// Each headline is built from real fields on the case. Where a figure was not
// computed, it says so rather than showing a zero: "not computable" is a
// meaningful answer on a credit file and must not be dressed up as 0.00.
// ---------------------------------------------------------------------------

type Tone = 'good' | 'warn' | 'bad' | 'neutral';

interface Figure {
  label: string;
  value: string;
  /** Smaller line under the value, for the caveat behind it. */
  note?: string;
  tone?: Tone;
}

interface Headline {
  verdict: string;
  tone: Tone;
  figures: Figure[];
}

const TONE_STYLE: Record<Tone, { bg: string; fg: string; icon: typeof CheckCircle2 }> = {
  good: { bg: 'hsl(78 35% 40% / 0.14)', fg: 'hsl(78 35% 28%)', icon: CheckCircle2 },
  warn: { bg: 'hsl(50 80% 55% / 0.22)', fg: 'hsl(35 72% 30%)', icon: AlertTriangle },
  bad: { bg: 'hsl(6 86% 39% / 0.12)', fg: 'var(--brand-deep-red)', icon: AlertTriangle },
  neutral: { bg: 'var(--brand-border)', fg: 'var(--brand-secondary-text)', icon: Clock },
};

function money(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (n === 0) return '₹0';
  const trim = (v: number) => String(Number(v.toFixed(v < 10 ? 2 : 1)));
  if (Math.abs(n) >= 1_00_00_000) return `₹${trim(n / 1_00_00_000)} Cr`;
  if (Math.abs(n) >= 1_00_000) return `₹${trim(n / 1_00_000)} L`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(n);
}

/** Minimal shape this component reads. Kept local so it cannot drift. */
interface HeadlineCase {
  requested_amount?: number;
  tenure_months?: number;
  purpose?: string;
  documents?: unknown[];
  coverage?: { completeness_score?: number; blockers?: string[]; warnings?: string[] };
  financial?: {
    metrics?: Array<{ value?: unknown; status?: string }>;
    llm_analysis?: { risk_level?: string };
  };
  reconciliation?: {
    status?: string;
    unresolved_amount?: string;
    unresolved_to_sales?: string | null;
    findings?: unknown[];
  };
  cashflow?: {
    average_monthly_credits?: string;
    dscr?: { value?: string | number | null; status?: string; reason?: string };
    account_coverage?: { coverage_ratio?: number };
  };
  policy_result?: { checks?: Array<{ status?: string }> };
  cam_versions?: Array<{
    recommendation?: {
      decision?: string;
      recommended_amount?: number;
      requested_amount?: number;
    };
  }>;
  decision?: { decision?: string; sanctioned_amount?: number | null } | null;
}

function buildHeadline(stageName: string, c: HeadlineCase): Headline | null {
  switch (stageName) {
    case 'intake': {
      // The one place the application facts belong.
      return {
        verdict: 'Application open',
        tone: 'neutral',
        figures: [
          { label: 'Requested', value: money(c.requested_amount) },
          { label: 'Tenure', value: `${c.tenure_months ?? 12} months` },
          { label: 'Purpose', value: c.purpose || 'Working capital' },
        ],
      };
    }

    case 'document_intelligence': {
      const count = c.documents?.length ?? 0;
      const score = c.coverage?.completeness_score;
      const pct = typeof score === 'number' ? Math.round(Math.max(0, score) * 100) : null;
      const blockers = c.coverage?.blockers?.length ?? 0;
      return {
        verdict: blockers > 0 ? 'Documents missing' : pct !== null && pct >= 70 ? 'Enough to work with' : 'Partial coverage',
        tone: blockers > 0 ? 'bad' : pct !== null && pct >= 70 ? 'good' : 'warn',
        figures: [
          { label: 'Documents read', value: String(count) },
          {
            label: 'Period covered',
            value: pct === null ? '—' : `${pct}%`,
            note: pct !== null && pct < 70 ? 'below the 70% needed for debt service' : undefined,
          },
          { label: 'Blocking issues', value: String(blockers), tone: blockers > 0 ? 'bad' : 'good' },
        ],
      };
    }

    case 'financial_analysis': {
      const metrics = c.financial?.metrics ?? [];
      const computed = metrics.filter(
        (m) => m.value !== null && m.value !== undefined && m.status !== 'not_computable',
      ).length;
      const risk = c.financial?.llm_analysis?.risk_level;
      const tone: Tone = risk === 'low' ? 'good' : risk === 'high' ? 'bad' : risk ? 'warn' : 'neutral';
      return {
        verdict: risk ? `${risk} risk` : 'Figures calculated',
        tone,
        figures: [
          { label: 'Ratios computed', value: String(computed) },
          {
            label: 'Could not compute',
            value: String(metrics.length - computed),
            note: metrics.length - computed > 0 ? 'inputs missing from the documents' : undefined,
          },
        ],
      };
    }

    case 'reconciliation': {
      const status = (c.reconciliation?.status || '').toLowerCase();
      const unresolved = c.reconciliation?.unresolved_amount;
      const share = c.reconciliation?.unresolved_to_sales;
      const resolved = status === 'explained_with_evidence' || status === 'no_material_gap';
      return {
        verdict: resolved ? 'Explained' : status === 'unresolved' ? 'Gap unexplained' : status || 'Checked',
        tone: resolved ? 'good' : 'bad',
        figures: [
          {
            label: 'Unexplained',
            value: money(unresolved),
            tone: resolved ? 'neutral' : 'bad',
          },
          {
            // `unresolved_to_sales` is stored as a RATIO, not a percentage —
            // msme/agent_reconcile.py writes unexplained/sales (so 3.2800
            // means 328%), and msme/agent_policy.py compares it against a
            // 0.05 threshold. Rendering it directly as a percent understated
            // a critical finding by 100x.
            label: 'Share of reported sales',
            value: share === null || share === undefined ? '—' : `${(Number(share) * 100).toFixed(0)}%`,
            tone: share !== null && share !== undefined && Number(share) > 0.05 ? 'bad' : undefined,
            note:
              share !== null && share !== undefined && Number(share) > 0.05
                ? 'above the 5% policy line'
                : undefined,
          },
          { label: 'Findings', value: String(c.reconciliation?.findings?.length ?? 0) },
        ],
      };
    }

    case 'cashflow_repayment': {
      const dscr = c.cashflow?.dscr;
      const computable = dscr?.value !== null && dscr?.value !== undefined && dscr?.status !== 'not_computable';
      const ratio = c.cashflow?.account_coverage?.coverage_ratio;
      return {
        verdict: computable ? 'Debt service computed' : 'Debt service withheld',
        tone: computable ? 'good' : 'warn',
        figures: [
          {
            label: 'Debt service cover',
            value: computable ? `${Number(dscr?.value).toFixed(2)}x` : 'Not computable',
            note: computable ? undefined : dscr?.reason,
            tone: computable ? 'good' : 'warn',
          },
          { label: 'Average monthly credits', value: money(c.cashflow?.average_monthly_credits) },
          {
            label: 'Statement coverage',
            value: typeof ratio === 'number' ? `${Math.round(ratio * 100)}%` : '—',
          },
        ],
      };
    }

    case 'credit_policy': {
      const checks = c.policy_result?.checks ?? [];
      const passed = checks.filter((k) => (k.status || '').toLowerCase() === 'pass').length;
      const exceptions = checks.filter((k) =>
        ['exception', 'fail', 'referred'].includes((k.status || '').toLowerCase()),
      ).length;
      return {
        verdict: exceptions === 0 ? 'All checks passed' : `${exceptions} exception${exceptions === 1 ? '' : 's'}`,
        tone: exceptions === 0 ? 'good' : 'warn',
        figures: [
          { label: 'Passed', value: `${passed} of ${checks.length}`, tone: 'good' },
          { label: 'Exceptions', value: String(exceptions), tone: exceptions > 0 ? 'warn' : 'good' },
        ],
      };
    }

    case 'appraisal': {
      const rec = c.cam_versions?.[c.cam_versions.length - 1]?.recommendation;
      const decision = (rec?.decision || '').replace(/_/g, ' ').toLowerCase();
      const tone: Tone = decision.includes('reject')
        ? 'bad'
        : decision.includes('condition') || decision.includes('review')
          ? 'warn'
          : decision
            ? 'good'
            : 'neutral';
      return {
        verdict: decision || 'Memo drafted',
        tone,
        figures: [
          { label: 'Requested', value: money(rec?.requested_amount ?? c.requested_amount) },
          {
            label: 'Recommended',
            value: money(rec?.recommended_amount),
            note: 'a draft for your judgement, not a sanction',
            tone,
          },
        ],
      };
    }

    case 'officer_decision': {
      const recorded = c.decision?.decision;
      const labels: Record<string, string> = {
        approve: 'Approved',
        reject: 'Rejected',
        further_review: 'Referred for review',
      };
      return {
        verdict: recorded ? labels[recorded] || recorded : 'Not yet recorded',
        tone: recorded === 'approve' ? 'good' : recorded === 'reject' ? 'bad' : recorded ? 'warn' : 'neutral',
        figures: [
          { label: 'Requested', value: money(c.requested_amount) },
          {
            label: 'Sanctioned',
            value: recorded === 'approve' ? money(c.decision?.sanctioned_amount) : recorded ? 'Not sanctioned' : '—',
          },
        ],
      };
    }

    default:
      return null;
  }
}

interface StageHeadlineProps {
  stageName: string;
  caseData: HeadlineCase | null | undefined;
}

export function StageHeadline({ stageName, caseData }: StageHeadlineProps) {
  if (!caseData) return null;
  const headline = buildHeadline(stageName, caseData);
  if (!headline) return null;

  const style = TONE_STYLE[headline.tone];
  const VerdictIcon = headline.tone === 'neutral' ? MinusCircle : style.icon;

  return (
    <div className="headline-band rounded-xl p-4 mb-5">
      <div className="flex items-center gap-2 mb-3.5">
        <span
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold capitalize"
          style={{ background: style.bg, color: style.fg }}
        >
          <VerdictIcon className="w-3.5 h-3.5" />
          {headline.verdict}
        </span>
      </div>

      <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-5 gap-y-3">
        {headline.figures.map((figure) => {
          const figureTone = figure.tone ? TONE_STYLE[figure.tone].fg : '#000';
          return (
            <div key={figure.label} className="min-w-0">
              <dd
                className="text-lg font-semibold tabular-nums leading-tight truncate"
                style={{ color: figureTone }}
                title={figure.value}
              >
                {figure.value}
              </dd>
              <dt className="text-[11px] mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
                {figure.label}
              </dt>
              {figure.note && (
                <dd className="text-[11px] mt-0.5 leading-snug" style={{ color: 'var(--brand-secondary-text)' }}>
                  {figure.note}
                </dd>
              )}
            </div>
          );
        })}
      </dl>
    </div>
  );
}
