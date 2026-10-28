import { useCallback, useEffect, useState } from 'react';
import { Clock, Gauge, AlertCircle, RefreshCw, Info } from 'lucide-react';
import {
  deskFetch,
  listCases,
  AWAITING_DOCUMENTS,
  IN_PROGRESS,
  BLOCKED,
  AWAITING_DECISION,
  type CaseSummary,
} from './deskApi';
import { CountFigure } from './Figure';

// ---------------------------------------------------------------------------
// Analytics built strictly from what the backend actually records:
//
//   GET /desk/metrics  -> per-stage { count, failures, total_latency_ms } for
//                         the "extract", "analyze" and "assist" stages, as
//                         accumulated by JsonCaseStore.record_metric().
//   GET /cases         -> created_at / updated_at / decision.at timestamps.
//
// Anything the backend does not record is rendered as an explicit
// "Not recorded" state. A metric with a real zero (e.g. 0 failures out of 12
// runs) renders as 0 — never conflated with missing data.
// ---------------------------------------------------------------------------

interface StageMetric {
  count: number;
  failures: number;
  total_latency_ms: number;
}

// Every bucket the backend actually records, from the four record_metric()
// call sites: "extract" and "analyze" (api/routers/cases.py), "assist"
// (same file), and "copilot_message" (api/routers/copilot.py). The last one
// was previously omitted here, so its time was excluded from the share-of-time
// denominator and its runs were missing from the totals.
type MetricKey = 'extract' | 'analyze' | 'assist' | 'copilot_message';

type MetricsPayload = Partial<Record<MetricKey, StageMetric>>;

const STAGES: Array<{
  key: MetricKey;
  label: string;
  blurb: string;
  /** Set when failures cannot be recorded for this bucket, so the UI says so. */
  failuresUntracked?: boolean;
}> = [
  { key: 'extract', label: 'Document processing', blurb: 'Upload and field extraction' },
  { key: 'analyze', label: 'Analysis pipeline', blurb: 'Reconcile, cash flow, policy' },
  {
    key: 'assist',
    label: 'Officer assist',
    blurb: 'Natural-language queries',
    // api/routers/cases.py records this with ok=True unconditionally, so a
    // failure can never increment the counter. Claiming 100% reliability from
    // that would be a fabricated number.
    failuresUntracked: true,
  },
  { key: 'copilot_message', label: 'Copilot', blurb: 'In-case assistant messages' },
];

function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${(ms / 60_000).toFixed(1)} min`;
}

function averageLatency(metric?: StageMetric): number | null {
  if (!metric || metric.count === 0) return null;
  return metric.total_latency_ms / metric.count;
}

export function AnalyticsDashboard() {
  const [metrics, setMetrics] = useState<MetricsPayload | null>(null);
  const [metricsUnavailable, setMetricsUnavailable] = useState<string | null>(null);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setMetricsUnavailable(null);
    try {
      // Cases are the hard requirement; metrics are best-effort so that a
      // missing/!200 metrics route degrades to "Not recorded" rather than
      // taking the whole page down.
      const caseList = await listCases();
      setCases(caseList);

      try {
        setMetrics(await deskFetch<MetricsPayload>('/desk/metrics'));
      } catch (metricsErr) {
        setMetrics(null);
        setMetricsUnavailable(
          metricsErr instanceof Error ? metricsErr.message : 'Metrics endpoint unavailable',
        );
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

  // Turnaround: creation → recorded decision. Only cases with both timestamps
  // can contribute, so the sample size is shown alongside the figure.
  const turnaroundSamples = cases
    .filter((c) => c.created_at && c.decision?.at)
    .map((c) => new Date(c.decision!.at!).getTime() - new Date(c.created_at!).getTime())
    .filter((ms) => Number.isFinite(ms) && ms >= 0);

  const avgTurnaround = turnaroundSamples.length
    ? turnaroundSamples.reduce((a, b) => a + b, 0) / turnaroundSamples.length
    : null;

  const totals = STAGES.reduce(
    (acc, stage) => {
      const metric = metrics?.[stage.key];
      if (metric) {
        acc.runs += metric.count;
        acc.failures += metric.failures;
        acc.recorded = true;
      }
      return acc;
    },
    { runs: 0, failures: 0, recorded: false },
  );

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-display font-semibold text-lg text-foreground">Underwriting analytics</h3>
        <p className="text-sm text-muted-foreground mt-0.5">
          Processing times and reliability, from recorded backend metrics
        </p>
      </div>
      <button
        type="button"
        onClick={() => void load()}
        disabled={loading}
        className="inline-flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-60"
      >
        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        Refresh
      </button>
    </div>
  );

  if (loading) {
    return (
      <div className="p-6 space-y-6">
        {header}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="bg-card rounded-lg border border-border p-4 animate-pulse">
              <div className="h-3 w-28 bg-muted rounded mb-3" />
              <div className="h-7 w-20 bg-muted rounded mb-2" />
              <div className="h-3 w-24 bg-muted rounded" />
            </div>
          ))}
        </div>
        <div className="bg-card rounded-lg border border-border p-5 animate-pulse">
          <div className="h-4 w-40 bg-muted rounded mb-4" />
          <div className="space-y-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-16 bg-muted/60 rounded-lg" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 space-y-6">
        {header}
        <div className="bg-card rounded-lg border border-destructive/30 p-10 text-center">
          <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
          <p className="font-medium text-foreground mb-1">Couldn't load analytics</p>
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
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      {header}

      {metricsUnavailable && (
        <div className="flex items-start gap-2.5 p-3 rounded-lg bg-muted/50 border border-border">
          <Info className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
          <p className="text-sm text-muted-foreground">
            Stage timings are unavailable. <code className="text-xs">/desk/metrics</code> returned:{' '}
            {metricsUnavailable}. Case turnaround below is still computed from case timestamps.
          </p>
        </div>
      )}

      {/* Average processing time per stage */}
      <section>
        <h4 className="text-sm font-semibold text-foreground mb-3">Average processing time</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          {STAGES.map((stage) => {
            const metric = metrics?.[stage.key];
            const avg = averageLatency(metric);
            return (
              <MetricCard
                key={stage.key}
                label={stage.label}
                hint={stage.blurb}
                value={avg === null ? null : formatDuration(avg)}
                footnote={
                  metric
                    ? `${metric.count} recorded run${metric.count === 1 ? '' : 's'}`
                    : 'Not recorded yet'
                }
              />
            );
          })}
          <MetricCard
            label="Case turnaround"
            hint="Creation to recorded decision"
            value={avgTurnaround === null ? null : formatDuration(avgTurnaround)}
            footnote={
              turnaroundSamples.length
                ? `${turnaroundSamples.length} decided case${turnaroundSamples.length === 1 ? '' : 's'}`
                : 'No decided cases yet'
            }
          />
        </div>
      </section>

      {/* Reliability */}
      <section>
        <h4 className="text-sm font-semibold text-foreground mb-3">Agent reliability</h4>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {STAGES.map((stage) => (
            <ReliabilityCard
              key={stage.key}
              label={stage.label}
              metric={metrics?.[stage.key]}
              failuresUntracked={stage.failuresUntracked}
            />
          ))}
        </div>
      </section>

      {/* Workload — always derivable from the case list */}
      <section className="desk-panel rounded-lg p-5">
        <h4 className="text-sm font-semibold text-foreground mb-1">Pending workload</h4>
        <p className="text-xs text-muted-foreground mb-4">Live counts from the case list.</p>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <Workload
            label="Awaiting decision"
            count={cases.filter((c) => AWAITING_DECISION.includes(c.status)).length}
            tone="text-info"
          />
          <Workload
            label="Awaiting documents"
            count={cases.filter((c) => AWAITING_DOCUMENTS.includes(c.status)).length}
            tone="text-warning"
          />
          <Workload
            label="In progress"
            count={cases.filter((c) => IN_PROGRESS.includes(c.status)).length}
            tone="text-primary"
          />
          <Workload
            label="Blocked"
            count={cases.filter((c) => BLOCKED.includes(c.status)).length}
            tone="text-destructive"
          />
        </div>
      </section>

      {/* Bottleneck view */}
      <section className="desk-panel rounded-lg p-5">
        <h4 className="text-sm font-semibold text-foreground mb-1">Where time is going</h4>
        <p className="text-xs text-muted-foreground mb-4">
          Share of total recorded processing time per stage.
        </p>
        {!totals.recorded ? (
          <p className="text-sm text-muted-foreground py-6 text-center">
            No stage timings recorded yet. Upload documents and run an analysis to populate this.
          </p>
        ) : (
          <div className="space-y-3">
            {(() => {
              const grand = STAGES.reduce(
                (sum, s) => sum + (metrics?.[s.key]?.total_latency_ms ?? 0),
                0,
              );
              return STAGES.map((stage) => {
                const metric = metrics?.[stage.key];
                const spent = metric?.total_latency_ms ?? 0;
                const pct = grand > 0 ? (spent / grand) * 100 : 0;
                return (
                  <div key={stage.key}>
                    <div className="flex items-center justify-between text-sm mb-1.5">
                      <span className="text-foreground">{stage.label}</span>
                      <span className="text-muted-foreground">
                        {metric ? `${formatDuration(spent)} (${pct.toFixed(0)}%)` : 'Not recorded'}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-muted overflow-hidden">
                      <div
                        className="h-full rounded-full bg-primary transition-all duration-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              });
            })()}
            <div className="flex items-center justify-between pt-3 mt-1 border-t border-border text-sm">
              <span className="text-muted-foreground">Total recorded runs</span>
              <span className="font-semibold text-foreground">
                {totals.runs} ({totals.failures} failed)
              </span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function MetricCard({
  label,
  hint,
  value,
  footnote,
}: {
  label: string;
  hint: string;
  value: string | null;
  footnote: string;
}) {
  return (
    <div className="desk-panel rounded-lg p-4">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="min-w-0">
          <div className="text-xs font-medium text-foreground truncate">{label}</div>
          <div className="text-[11px] text-muted-foreground truncate">{hint}</div>
        </div>
        <Clock className="w-4 h-4 text-muted-foreground flex-shrink-0" />
      </div>
      {value === null ? (
        <div className="text-sm font-medium text-muted-foreground mb-1">Not recorded</div>
      ) : (
        <div className="text-2xl font-semibold text-foreground mb-1 tabular-nums">{value}</div>
      )}
      <div className="text-xs text-muted-foreground tabular-nums">{footnote}</div>
    </div>
  );
}

function ReliabilityCard({
  label,
  metric,
  failuresUntracked,
}: {
  label: string;
  metric?: StageMetric;
  failuresUntracked?: boolean;
}) {
  const shell = (body: React.ReactNode) => (
    <div className="desk-panel rounded-lg p-4">
      <div className="flex items-start justify-between gap-2 mb-2">
        <div className="text-xs font-medium text-foreground">{label}</div>
        <Gauge className="w-4 h-4 text-muted-foreground flex-shrink-0" />
      </div>
      {body}
    </div>
  );

  if (!metric || metric.count === 0) {
    return shell(
      <>
        <div className="text-sm font-medium text-muted-foreground mb-1">Not recorded</div>
        <div className="text-xs text-muted-foreground">No runs yet</div>
      </>,
    );
  }

  // When the backend cannot record a failure for this stage, a success rate
  // computed from its failure counter would always read 100% — a fabricated
  // figure. Report the run count and say the rate is untracked.
  if (failuresUntracked) {
    return shell(
      <>
        <div className="text-sm font-medium text-muted-foreground mb-1">Not tracked</div>
        <div className="text-xs text-muted-foreground tabular-nums">
          {metric.count} run{metric.count === 1 ? '' : 's'}, failures not recorded for this stage
        </div>
      </>,
    );
  }

  const failureRate = (metric.failures / metric.count) * 100;
  const successRate = 100 - failureRate;
  const tone =
    failureRate === 0 ? 'text-success' : failureRate < 15 ? 'text-warning' : 'text-destructive';

  return shell(
    <>
      <div className={`text-2xl font-semibold mb-1 tabular-nums ${tone}`}>
        {successRate.toFixed(1)}%
      </div>
      <div className="text-xs text-muted-foreground tabular-nums">
        {metric.failures} failed of {metric.count} run{metric.count === 1 ? '' : 's'}
      </div>
    </>,
  );
}

function Workload({ label, count, tone }: { label: string; count: number; tone: string }) {
  return (
    <div className="p-3 bg-muted/30 rounded-lg">
      <div className={`text-2xl font-semibold ${tone}`}>
        <CountFigure value={count} />
      </div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
