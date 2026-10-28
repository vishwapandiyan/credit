import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileText,
  CheckCircle2,
  AlertCircle,
  ArrowRight,
  Plus,
  RefreshCw,
  Upload,
  Clock,
} from 'lucide-react';
import {
  listCases,
  deskFetch,
  rupees,
  shortRupees,
  timeAgo,
  ageLabel,
  AWAITING_DOCUMENTS,
  IN_PROGRESS,
  BLOCKED,
  AWAITING_DECISION,
  COMPLETED,
  NEEDS_OFFICER,
  type CaseSummary,
} from './deskApi';
import { StatusBadge } from './StatusBadge';
import { NewCaseModal } from './NewCaseModal';
import { CountFigure } from './Figure';

// ---------------------------------------------------------------------------
// Home dashboard.
//
// This is the page the officer lands on, so it has to be worth landing on. It
// is built entirely from two real sources — GET /cases and GET /desk/metrics —
// and shows the four things an officer actually asks on opening the desk:
//
//   What is on my desk, in money?   portfolio band
//   Where is everything?            status band
//   What came in recently?          recent list
//   What has been sitting longest?  ageing list
//
// Nothing here is padding. The previous version gave half the page to a
// "requires your attention" panel that is empty most of the time, which left
// a hole in the layout; that is now a compact tile in a side stack, so an
// empty queue reads as good news instead of a broken column.
// ---------------------------------------------------------------------------

/** Per-stage timing the backend records via record_metric(). */
interface StageMetric {
  count: number;
  failures: number;
  total_latency_ms: number;
}
type MetricsPayload = Partial<Record<'extract' | 'analyze' | 'assist' | 'copilot_message', StageMetric>>;

interface HomeDashboardProps {
  onOpenCase: (caseId: string) => void;
}

function numericAmount(value?: string | number | null): number {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function HomeDashboard({ onOpenCase }: HomeDashboardProps) {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCases(await listCases());
      // Throughput is a nice-to-have; a missing metrics route must not take
      // the whole page down.
      try {
        setMetrics(await deskFetch<MetricsPayload>('/desk/metrics'));
      } catch {
        setMetrics(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the underwriting desk API');
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const view = useMemo(() => {
    const requested = cases.reduce((sum, c) => sum + numericAmount(c.requested_amount), 0);
    const sanctioned = cases.reduce(
      (sum, c) =>
        c.decision?.decision === 'approve' ? sum + numericAmount(c.decision.sanctioned_amount) : sum,
      0,
    );
    const largest = cases.reduce((max, c) => Math.max(max, numericAmount(c.requested_amount)), 0);

    const outcomes = cases.reduce<Record<string, number>>((acc, c) => {
      const d = c.decision?.decision;
      if (d) acc[d] = (acc[d] || 0) + 1;
      return acc;
    }, {});

    const recent = [...cases].sort((a, b) => {
      const at = a.updated_at || a.created_at;
      const bt = b.updated_at || b.created_at;
      return (bt ? new Date(bt).getTime() : 0) - (at ? new Date(at).getTime() : 0);
    });

    // Oldest first: on a credit desk, the thing that has been waiting longest
    // is the thing most likely to need chasing.
    const openCases = cases.filter((c) => !COMPLETED.includes(c.status));
    const ageing = [...openCases].sort((a, b) => {
      const at = a.created_at ? new Date(a.created_at).getTime() : Date.now();
      const bt = b.created_at ? new Date(b.created_at).getTime() : Date.now();
      return at - bt;
    });

    return {
      requested,
      sanctioned,
      largest,
      average: cases.length ? requested / cases.length : 0,
      outcomes,
      recent,
      ageing,
      openCount: openCases.length,
      attention: cases.filter((c) => NEEDS_OFFICER.includes(c.status)),
      counts: {
        total: cases.length,
        needsDocuments: cases.filter((c) => AWAITING_DOCUMENTS.includes(c.status)).length,
        inProgress: cases.filter((c) => IN_PROGRESS.includes(c.status)).length,
        awaitingDecision: cases.filter((c) => AWAITING_DECISION.includes(c.status)).length,
        blocked: cases.filter((c) => BLOCKED.includes(c.status)).length,
        completed: cases.filter((c) => COMPLETED.includes(c.status)).length,
      },
    };
  }, [cases]);

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-semibold text-lg text-foreground">Operations overview</h3>
        <p className="text-sm text-muted-foreground mt-0.5">
          Working capital applications on your desk
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
        >
          <Plus className="w-4 h-4" />
          New application
        </button>
      </div>
    </div>
  );

  const modal = (
    <NewCaseModal
      open={showCreate}
      onClose={() => setShowCreate(false)}
      onCreated={(caseId) => {
        void load();
        onOpenCase(caseId);
      }}
    />
  );

  if (loading) {
    return (
      <div className="p-6 space-y-5">
        {header}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card rounded-lg border border-border p-4 animate-pulse">
              <div className="h-7 w-24 bg-muted rounded mb-2" />
              <div className="h-3 w-20 bg-muted rounded" />
            </div>
          ))}
        </div>
        <div className="bg-card rounded-lg border border-border p-5 animate-pulse">
          <div className="h-4 w-40 bg-muted rounded mb-4" />
          <div className="space-y-2">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-11 bg-muted/60 rounded-lg" />
            ))}
          </div>
        </div>
        {modal}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 space-y-5">
        {header}
        <div className="desk-panel rounded-lg p-10 text-center" style={{ borderColor: 'hsl(6 86% 39% / 0.3)' }}>
          <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
          <p className="font-medium text-foreground mb-1">Couldn't load your cases</p>
          <p className="text-sm text-muted-foreground mb-5">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Try again
          </button>
        </div>
        {modal}
      </div>
    );
  }

  if (cases.length === 0) {
    return (
      <div className="p-6 space-y-5">
        {header}
        <div className="desk-panel rounded-lg p-12 text-center">
          <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <p className="text-lg font-medium text-foreground mb-1">No applications yet</p>
          <p className="text-sm text-muted-foreground mb-6">
            Create a working capital application to start underwriting.
          </p>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
          >
            <Plus className="w-4 h-4" />
            New application
          </button>
        </div>
        {modal}
      </div>
    );
  }

  return (
    <div className="p-6 space-y-5">
      {header}

      {/* Money first. This is what an officer wants to know on arrival, and it
          was missing entirely before. */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4" aria-label="Portfolio on the desk">
        <ValueTile
          label="Requested on the desk"
          value={shortRupees(view.requested)}
          foot={`across ${view.counts.total} application${view.counts.total === 1 ? '' : 's'}`}
          emphasis
        />
        <ValueTile
          label="Sanctioned"
          value={shortRupees(view.sanctioned)}
          foot={
            view.outcomes.approve
              ? `${view.outcomes.approve} approved`
              : 'nothing approved yet'
          }
          tone={view.sanctioned > 0 ? 'text-success' : undefined}
        />
        <ValueTile
          label="Average ticket"
          value={shortRupees(view.average)}
          foot={`largest ${shortRupees(view.largest)}`}
        />
        <ValueTile
          label="Open on your desk"
          value={String(view.openCount)}
          foot={
            view.ageing[0]?.created_at
              ? `oldest waiting ${ageLabel(view.ageing[0].created_at)}`
              : 'nothing open'
          }
          tone={view.openCount > 0 ? 'text-primary' : undefined}
        />
      </section>

      {/* Where everything sits */}
      <section
        className="desk-panel rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-border grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 overflow-hidden"
        aria-label="Case counts by state"
      >
        <StatCell label="Total" value={view.counts.total} />
        <StatCell label="Needs documents" value={view.counts.needsDocuments} tone="text-warning" accent />
        <StatCell label="In progress" value={view.counts.inProgress} tone="text-info" />
        <StatCell label="Awaiting decision" value={view.counts.awaitingDecision} tone="text-primary" accent />
        <StatCell label="Blocked" value={view.counts.blocked} tone="text-destructive" accent />
        <StatCell label="Completed" value={view.counts.completed} tone="text-success" />
      </section>

      {/* Recent list gets the width; the narrow stack carries the things that
          are usually short or empty. */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <section className="desk-panel rounded-lg p-5 xl:col-span-2">
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <h4 className="font-semibold text-base text-foreground">Recent applications</h4>
            <span className="text-xs text-muted-foreground">most recently updated first</span>
          </div>
          <ul className="divide-y divide-border">
            {view.recent.slice(0, 6).map((item) => {
              // Bar width is the case's share of the largest ticket, so the
              // column reads as relative size at a glance.
              const share = view.largest > 0 ? (numericAmount(item.requested_amount) / view.largest) * 100 : 0;
              return (
                <li key={item.case_id}>
                  <button
                    type="button"
                    onClick={() => onOpenCase(item.case_id)}
                    className="w-full flex items-center gap-4 py-2.5 text-left group hover:bg-black/[0.015] rounded-md px-2 -mx-2 transition-colors"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-sm text-foreground truncate group-hover:text-primary transition-colors">
                        {item.business_name}
                      </span>
                      <span className="block text-xs text-muted-foreground mt-0.5">
                        {timeAgo(item.updated_at || item.created_at)}
                      </span>
                    </span>

                    <span className="hidden sm:block w-24 flex-shrink-0">
                      <span className="block h-1 rounded-full overflow-hidden" style={{ background: 'var(--brand-border)' }}>
                        <span
                          className="block h-full rounded-full"
                          style={{ width: `${share}%`, background: 'var(--brand-deep-red)', opacity: 0.55 }}
                        />
                      </span>
                    </span>

                    <span className="text-sm font-medium text-foreground tabular-nums flex-shrink-0 w-24 text-right">
                      {rupees(item.requested_amount)}
                    </span>

                    <span className="flex-shrink-0">
                      <StatusBadge status={item.status} decision={item.decision} size="sm" />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="space-y-5">
          {/* Compact when empty, which is the normal case */}
          <section className="desk-panel rounded-lg p-5">
            <h4 className="font-semibold text-base text-foreground mb-3">Needs you</h4>
            {view.attention.length === 0 ? (
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="w-4 h-4 text-success flex-shrink-0 mt-0.5" />
                <p className="text-sm text-muted-foreground">
                  Nothing is blocked or waiting on documents.
                </p>
              </div>
            ) : (
              <ul className="space-y-1">
                {view.attention.slice(0, 4).map((item) => (
                  <li key={item.case_id}>
                    <button
                      type="button"
                      onClick={() => onOpenCase(item.case_id)}
                      className="w-full flex items-center justify-between gap-2 p-2 -mx-2 rounded-md hover:bg-black/[0.02] transition-colors text-left"
                    >
                      <span className="min-w-0">
                        <span className="block text-sm font-medium text-foreground truncate">
                          {item.business_name}
                        </span>
                        <span className="flex items-center gap-1.5 text-xs text-muted-foreground mt-0.5">
                          {AWAITING_DOCUMENTS.includes(item.status) && <Upload className="w-3 h-3" />}
                          {whyAttention(item.status)}
                        </span>
                      </span>
                      <ArrowRight className="w-4 h-4 text-muted-foreground flex-shrink-0" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Ageing: the genuinely useful queue view on a credit desk */}
          <section className="desk-panel rounded-lg p-5">
            <h4 className="font-semibold text-base text-foreground mb-1">Waiting longest</h4>
            <p className="text-xs text-muted-foreground mb-3">Open applications, oldest first</p>
            {view.ageing.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing open.</p>
            ) : (
              <ul className="space-y-2">
                {view.ageing.slice(0, 4).map((item) => (
                  <li key={item.case_id}>
                    <button
                      type="button"
                      onClick={() => onOpenCase(item.case_id)}
                      className="w-full flex items-center justify-between gap-3 p-2 -mx-2 rounded-md hover:bg-black/[0.02] transition-colors text-left"
                    >
                      <span className="text-sm text-foreground truncate min-w-0">
                        {item.business_name}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs tabular-nums flex-shrink-0 text-muted-foreground">
                        <Clock className="w-3 h-3" />
                        {ageLabel(item.created_at)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Bottom row: readiness and throughput side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <section className="desk-panel rounded-lg p-5">
          <h4 className="font-semibold text-base text-foreground mb-1">Document readiness</h4>
          <p className="text-xs text-muted-foreground mb-4">
            How far each application's documents have taken it
          </p>
          <div className="grid grid-cols-3 gap-4">
            <Completeness
              label="Sufficient"
              count={cases.filter((c) => [...AWAITING_DECISION, ...COMPLETED].includes(c.status)).length}
              total={cases.length}
              tone="text-success"
            />
            <Completeness
              label="Awaiting documents"
              count={cases.filter((c) => AWAITING_DOCUMENTS.includes(c.status)).length}
              total={cases.length}
              tone="text-warning"
            />
            <Completeness
              label="Being processed"
              count={cases.filter((c) => IN_PROGRESS.includes(c.status)).length}
              total={cases.length}
              tone="text-info"
            />
          </div>
        </section>

        <section className="desk-panel rounded-lg p-5">
          <h4 className="font-semibold text-base text-foreground mb-1">Processing speed</h4>
          <p className="text-xs text-muted-foreground mb-4">
            Average time per step, measured across every run on this desk
          </p>
          {metrics ? (
            <ul className="space-y-3">
              {[
                { key: 'extract' as const, label: 'Reading documents' },
                { key: 'analyze' as const, label: 'Running the analysis' },
                { key: 'assist' as const, label: 'Answering your questions' },
              ].map((row) => {
                const m = metrics[row.key];
                const avg = m && m.count > 0 ? m.total_latency_ms / m.count : null;
                return (
                  <li key={row.key} className="flex items-baseline justify-between gap-3">
                    <span className="text-sm text-foreground">{row.label}</span>
                    <span className="text-right">
                      <span className="block text-sm font-semibold tabular-nums text-foreground">
                        {avg === null ? 'Not recorded' : `${(avg / 1000).toFixed(1)}s`}
                      </span>
                      {m && m.count > 0 && (
                        <span className="block text-[11px] text-muted-foreground tabular-nums">
                          {m.count} run{m.count === 1 ? '' : 's'}
                        </span>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Timings are not available right now.</p>
          )}
        </section>
      </div>

      {modal}
    </div>
  );
}

/** Says what the officer has to do, not what state the machine is in. */
function whyAttention(status: string): string {
  if (status === 'intake') return 'Upload documents to start';
  if (status === 'needs_documents') return 'Add the missing documents';
  if (status === 'analysis_failed') return 'Analysis failed, needs a re-run';
  if (status === 'policy_blocked') return 'A policy check blocked this';
  return status.replace(/_/g, ' ');
}

/** A headline figure, usually money. */
function ValueTile({
  label,
  value,
  foot,
  tone,
  emphasis,
}: {
  label: string;
  value: string;
  foot: string;
  tone?: string;
  emphasis?: boolean;
}) {
  return (
    <div
      className="desk-panel rounded-lg px-4 py-4"
      style={emphasis ? { borderColor: 'hsl(6 86% 39% / 0.28)' } : undefined}
    >
      <div className={`text-2xl font-semibold tabular-nums leading-none ${tone || 'text-foreground'}`}>
        {value}
      </div>
      <div className="text-xs font-medium text-foreground mt-2">{label}</div>
      <div className="text-[11px] text-muted-foreground mt-0.5">{foot}</div>
    </div>
  );
}

/**
 * One figure in the status band. The accent rule only draws when the count is
 * non-zero, so a quiet desk looks quiet.
 */
function StatCell({
  label,
  value,
  tone = 'text-foreground',
  accent,
}: {
  label: string;
  value: number;
  tone?: string;
  accent?: boolean;
}) {
  const showAccent = Boolean(accent) && value > 0;
  return (
    <div className={`px-4 py-4 ${showAccent ? `stat-accent ${tone}` : ''}`}>
      <div className={`text-[1.75rem] font-semibold leading-none ${tone}`}>
        <CountFigure value={value} />
      </div>
      <div className="text-xs text-muted-foreground mt-2">{label}</div>
    </div>
  );
}

function Completeness({
  label,
  count,
  total,
  tone,
}: {
  label: string;
  count: number;
  total: number;
  tone: string;
}) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className={tone}>
      <div className="flex items-baseline gap-1.5 mb-1">
        <span className="text-2xl font-semibold leading-none">
          <CountFigure value={count} />
        </span>
        <span className="text-sm text-muted-foreground tabular-nums">of {total}</span>
      </div>
      <div className="text-xs text-muted-foreground mb-2">{label}</div>
      <div
        className="h-2 rounded-full overflow-hidden"
        style={{ background: 'var(--brand-border)' }}
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={label}
      >
        <div
          className="h-full rounded-full bg-current transition-[width] duration-500 ease-out"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}
