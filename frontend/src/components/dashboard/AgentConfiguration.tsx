import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  Loader2,
  RotateCcw,
  Shield,
  Sparkles,
  TrendingUp,
  Scale,
} from 'lucide-react';
import { deskFetch } from './deskApi';

// ---------------------------------------------------------------------------
// Financial Agent Configuration
//
// The numbers that decide outcomes on this desk — the debt-service floor, the
// working-capital multiples, the statement-coverage bar, the grade bands —
// used to be literals spread across five agent modules. This screen is the
// single place they are set, and the backend (msme/risk_profile.py) stamps the
// chosen profile onto every case when its analysis starts, so a file records
// the appetite it was judged against.
//
// Two deliberate restraints, because a settings screen is where products
// usually drown an officer:
//
//   * The default view is three postures and a row of current values. Sliders
//     and per-setting explanations appear only when asked for. An officer who
//     wants "lend more carefully" picks Conservative and leaves.
//
//   * Nothing changes until Apply. A slider that silently re-rates the book
//     would be indefensible on a credit desk.
//
// The "what will this affect" answer is a real replay of the cases already on
// the desk, computed in Python, not a model's guess. The only model call on
// this screen is Review, which an officer presses deliberately on a custom
// profile — see the note on that button below.
// ---------------------------------------------------------------------------

interface Knob {
  key: string;
  label: string;
  group: string;
  unit: 'ratio' | 'multiple' | 'percent';
  default: number;
  minimum: number;
  maximum: number;
  step: number;
  stricter: 'up' | 'down';
  raising: string;
  lowering: string;
  affects: string[];
  rationale: string;
  value: number;
  is_default: boolean;
  deviation: string | null;
}

interface Template {
  id: string;
  name: string;
  summary: string;
  posture: string;
  values: Record<string, number>;
}

interface GradingLadder {
  bands: Array<{ grade: string; min_pass_rate: number }>;
  outcomes: Array<{ passed: number; of: number; rate: number; grade: string }>;
  unreachable_grades: string[];
  rule_count: number;
}

interface ActiveProfile {
  template: string;
  values: Record<string, number>;
  updated_at: string | null;
  updated_by: string | null;
}

interface ConfigPayload {
  active: ActiveProfile;
  templates: Template[];
  knobs: Knob[];
  groups: string[];
  grading: GradingLadder;
}

interface Impact {
  cases_considered: number;
  cases_changed: number;
  totals: { decision_changes: number; grade_changes: number; amount_changes: number };
  net_amount_change: number;
  changes: Array<{
    case_id: string;
    business_name: string;
    decision_from: string | null;
    decision_to: string | null;
    grade_from: string | null;
    grade_to: string | null;
    amount_from: number | null;
    amount_to: number | null;
  }>;
  direction: { summary: string; stricter: string[]; looser: string[] };
  limitations: string[];
}

interface PreviewPayload {
  values: Record<string, number>;
  knobs: Knob[];
  grading: GradingLadder;
  impact: Impact;
}

const TEMPLATE_ICON: Record<string, typeof Shield> = {
  conservative: Shield,
  balanced: Scale,
  growth: TrendingUp,
};

/** Settings an officer changes to alter lending. Grading is folded away. */
const PRIMARY_GROUPS = ['Repayment capacity', 'Balance sheet', 'Reconciliation', 'Loan sizing', 'Data sufficiency'];

function formatValue(unit: Knob['unit'], value: number): string {
  if (unit === 'percent') return `${Math.round(value * 100)}%`;
  if (unit === 'multiple') return `${Number(value.toFixed(2))}x`;
  return value.toFixed(2);
}

function shortMoney(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '+';
  if (abs >= 1_00_00_000) return `${sign}₹${Number((abs / 1_00_00_000).toFixed(2))} Cr`;
  if (abs >= 1_00_000) return `${sign}₹${Number((abs / 1_00_000).toFixed(1))} L`;
  return `${sign}₹${abs.toLocaleString('en-IN')}`;
}

const DECISION_LABEL: Record<string, string> = {
  APPROVE: 'Approve',
  APPROVE_WITH_CONDITIONS: 'Approve with conditions',
  REJECT: 'Reject',
  FURTHER_REVIEW_REQUIRED: 'Further review',
};

export function AgentConfiguration() {
  const [data, setData] = useState<ConfigPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // The candidate profile. Null means "showing exactly what is in force".
  const [draft, setDraft] = useState<{ template: string; values: Record<string, number> } | null>(null);
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [saved, setSaved] = useState(false);

  const [openKnob, setOpenKnob] = useState<string | null>(null);
  const [showGrading, setShowGrading] = useState(false);

  const [review, setReview] = useState<{ review: string | null; source: string; error?: string } | null>(null);
  const [reviewing, setReviewing] = useState(false);

  const load = useCallback(async () => {
    try {
      const payload = await deskFetch<ConfigPayload>('/desk/risk-profile');
      setData(payload);
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load configuration');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const activeValues = data?.active.values ?? null;
  const candidateValues = draft?.values ?? activeValues;
  const selectedTemplate = draft?.template ?? data?.active.template ?? 'balanced';

  const dirty = useMemo(() => {
    if (!draft || !activeValues) return false;
    return Object.keys(activeValues).some(
      (key) => Math.abs((draft.values[key] ?? 0) - activeValues[key]) > 1e-9,
    );
  }, [draft, activeValues]);

  // Preview is a server-side replay, so it is debounced rather than fired on
  // every slider tick.
  const previewTimer = useRef<number | null>(null);
  useEffect(() => {
    if (!dirty || !candidateValues) {
      setPreview(null);
      return;
    }
    setPreviewing(true);
    if (previewTimer.current) window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => {
      deskFetch<PreviewPayload>('/desk/risk-profile/preview', {
        method: 'POST',
        body: JSON.stringify({ values: candidateValues }),
      })
        .then(setPreview)
        .catch(() => setPreview(null))
        .finally(() => setPreviewing(false));
    }, 350);
    return () => {
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
    };
  }, [dirty, candidateValues]);

  const pickTemplate = (template: Template) => {
    setReview(null);
    setSaved(false);
    setDraft({ template: template.id, values: { ...template.values } });
  };

  const startCustom = () => {
    setReview(null);
    setSaved(false);
    setDraft({ template: 'custom', values: { ...(candidateValues || {}) } });
  };

  const setKnob = (key: string, value: number) => {
    setReview(null);
    setSaved(false);
    setDraft((previous) => ({
      template: 'custom',
      values: { ...(previous?.values ?? activeValues ?? {}), [key]: value },
    }));
  };

  const discard = () => {
    setDraft(null);
    setPreview(null);
    setReview(null);
    setSaved(false);
  };

  const apply = async () => {
    if (!draft) return;
    setApplying(true);
    try {
      await deskFetch('/desk/risk-profile', {
        method: 'PUT',
        body: JSON.stringify({ template: draft.template, values: draft.values }),
      });
      await load();
      setDraft(null);
      setPreview(null);
      setSaved(true);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not save configuration');
    } finally {
      setApplying(false);
    }
  };

  // The one model call on this screen. Pressed deliberately, and only useful
  // for a hand-built profile: the effect of any single setting is authored
  // copy below, but whether nine hand-picked numbers contradict each other is
  // a novel combination that cannot be pre-written.
  const runReview = async () => {
    if (!candidateValues) return;
    setReviewing(true);
    try {
      const result = await deskFetch<{ review: string | null; source: string; error?: string }>(
        '/desk/risk-profile/review',
        { method: 'POST', body: JSON.stringify({ values: candidateValues }) },
      );
      setReview(result);
    } catch (err) {
      setReview({ review: null, source: 'unavailable', error: err instanceof Error ? err.message : 'Review failed' });
    } finally {
      setReviewing(false);
    }
  };

  if (loadError && !data) {
    return (
      <div className="p-6 rounded-xl border text-sm" style={{ borderColor: 'var(--brand-border)' }}>
        <div className="flex items-center gap-2 mb-1" style={{ color: 'var(--brand-deep-red)' }}>
          <AlertTriangle className="w-4 h-4" />
          Configuration could not be loaded
        </div>
        <p style={{ color: 'var(--brand-secondary-text)' }}>{loadError}</p>
        <button type="button" onClick={() => void load()} className="mt-3 text-xs font-medium underline">
          Try again
        </button>
      </div>
    );
  }

  if (!data || !candidateValues) {
    return (
      <div className="flex items-center gap-2 p-6 text-sm" style={{ color: 'var(--brand-secondary-text)' }}>
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading configuration
      </div>
    );
  }

  const knobs = preview?.knobs ?? data.knobs;
  const knobByKey = new Map(knobs.map((k) => [k.key, k]));
  const grading = preview?.grading ?? data.grading;
  const isCustom = selectedTemplate === 'custom';

  return (
    <div className="space-y-6 pb-28">
      {/* --- Posture ------------------------------------------------------ */}
      <section>
        <h3 className="text-sm font-semibold mb-1">Lending posture</h3>
        <p className="text-xs mb-3" style={{ color: 'var(--brand-secondary-text)' }}>
          Sets every threshold the agents judge a case against. Applies to new analyses;
          cases already appraised keep the settings they were run under.
        </p>

        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {data.templates.map((template) => {
            const Icon = TEMPLATE_ICON[template.id] ?? Scale;
            const selected = selectedTemplate === template.id;
            const inForce = data.active.template === template.id && !dirty;
            return (
              <button
                key={template.id}
                type="button"
                onClick={() => pickTemplate(template)}
                aria-pressed={selected}
                className="text-left p-4 rounded-xl border-2 transition-colors"
                style={{
                  borderColor: selected ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                  background: selected ? 'hsl(6 86% 39% / 0.04)' : 'var(--brand-card-white)',
                }}
              >
                <div className="flex items-center justify-between mb-2">
                  <Icon className="w-4 h-4" style={{ color: 'var(--brand-deep-red)' }} />
                  {inForce && (
                    <span
                      className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                      style={{ background: 'var(--brand-sage-green)', color: '#000' }}
                    >
                      in force
                    </span>
                  )}
                </div>
                <div className="text-sm font-semibold">{template.name}</div>
                <p className="text-xs mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                  {template.summary}
                </p>
              </button>
            );
          })}

          {/* Fourth slot: hand-tune. */}
          <button
            type="button"
            onClick={startCustom}
            aria-pressed={isCustom}
            className="text-left p-4 rounded-xl border-2 border-dashed transition-colors"
            style={{
              borderColor: isCustom ? 'var(--brand-deep-red)' : 'var(--brand-border)',
              background: isCustom ? 'hsl(6 86% 39% / 0.04)' : 'transparent',
            }}
          >
            <div className="flex items-center justify-between mb-2">
              <Sparkles className="w-4 h-4" style={{ color: 'var(--brand-deep-red)' }} />
              {data.active.template === 'custom' && !dirty && (
                <span
                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                  style={{ background: 'var(--brand-sage-green)', color: '#000' }}
                >
                  in force
                </span>
              )}
            </div>
            <div className="text-sm font-semibold">Personalise</div>
            <p className="text-xs mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
              Set each threshold yourself, starting from where you are now.
            </p>
          </button>
        </div>
      </section>

      {/* --- Settings ----------------------------------------------------- */}
      <section>
        <div className="flex items-baseline justify-between mb-3">
          <h3 className="text-sm font-semibold">
            {isCustom ? 'Your settings' : `${data.templates.find((t) => t.id === selectedTemplate)?.name ?? 'Current'} settings`}
          </h3>
          <span className="text-xs" style={{ color: 'var(--brand-secondary-text)' }}>
            Select a setting to see what moving it does
          </span>
        </div>

        <div className="rounded-xl border overflow-hidden" style={{ borderColor: 'var(--brand-border)' }}>
          {PRIMARY_GROUPS.map((group) => {
            const groupKnobs = knobs.filter((k) => k.group === group);
            if (!groupKnobs.length) return null;
            return (
              <div key={group} className="border-b last:border-b-0" style={{ borderColor: 'var(--brand-border)' }}>
                <div
                  className="px-4 py-1.5 text-[11px] font-medium"
                  style={{ background: 'var(--brand-warm-white)', color: 'var(--brand-secondary-text)' }}
                >
                  {group}
                </div>
                {groupKnobs.map((knob) => (
                  <KnobRow
                    key={knob.key}
                    knob={knob}
                    value={candidateValues[knob.key]}
                    editable={isCustom}
                    expanded={openKnob === knob.key}
                    onToggle={() => setOpenKnob(openKnob === knob.key ? null : knob.key)}
                    onChange={(v) => setKnob(knob.key, v)}
                  />
                ))}
              </div>
            );
          })}
        </div>

        {isCustom && (
          <div className="mt-3 flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={() => void runReview()}
              disabled={reviewing}
              className="flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-lg border transition-colors disabled:opacity-60"
              style={{ borderColor: 'var(--brand-border)' }}
            >
              {reviewing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              Review these settings
            </button>
            <span className="text-xs" style={{ color: 'var(--brand-secondary-text)' }}>
              Checks whether your settings pull against each other. The only step here that asks a model.
            </span>
          </div>
        )}

        {review && (
          <div
            className="mt-3 p-3 rounded-lg text-sm"
            style={{ background: 'hsl(6 86% 39% / 0.05)' }}
          >
            {review.review ? (
              <>
                <p>{review.review}</p>
                <p className="text-[11px] mt-2" style={{ color: 'var(--brand-secondary-text)' }}>
                  {review.source === 'model' ? 'Written by the model. Advisory only.' : 'Standard guidance for this posture.'}
                </p>
              </>
            ) : (
              <p style={{ color: 'var(--brand-secondary-text)' }}>{review.error}</p>
            )}
          </div>
        )}
      </section>

      {/* --- What would change ------------------------------------------- */}
      {dirty && (
        <ImpactPanel impact={preview?.impact ?? null} loading={previewing} />
      )}

      {/* --- Grading ------------------------------------------------------ */}
      <section>
        <button
          type="button"
          onClick={() => setShowGrading((v) => !v)}
          aria-expanded={showGrading}
          className="w-full flex items-center justify-between p-4 rounded-xl border text-left"
          style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
        >
          <div>
            <div className="text-sm font-semibold">How the agent sets the grade</div>
            <p className="text-xs mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
              {grading.rule_count} policy checks run on every case. The share that pass decides the letter.
            </p>
          </div>
          <ChevronDown
            className="w-4 h-4 flex-shrink-0 transition-transform duration-300"
            style={{ transform: showGrading ? 'rotate(180deg)' : 'none' }}
          />
        </button>

        {showGrading && <GradingPanel grading={grading} knobByKey={knobByKey} values={candidateValues} />}
      </section>

      {/* --- Commit bar --------------------------------------------------- */}
      {(dirty || saved) && (
        <div
          className="fixed bottom-0 left-0 right-0 z-30 px-6 py-3 border-t flex items-center justify-between gap-4 flex-wrap"
          style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
        >
          {saved ? (
            <div className="flex items-center gap-2 text-sm">
              <Check className="w-4 h-4" style={{ color: 'var(--brand-sage-green)' }} />
              Settings applied. New analyses will use them.
            </div>
          ) : (
            <>
              <div className="text-sm min-w-0">
                <span className="font-medium">Not applied yet.</span>{' '}
                <span style={{ color: 'var(--brand-secondary-text)' }}>
                  Cases already appraised are unaffected.
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={discard}
                  className="flex items-center gap-1.5 text-sm px-3 py-2 rounded-lg border"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Discard
                </button>
                <button
                  type="button"
                  onClick={() => void apply()}
                  disabled={applying}
                  className="flex items-center gap-1.5 text-sm font-medium px-4 py-2 rounded-lg text-white disabled:opacity-60"
                  style={{ background: 'var(--brand-deep-red)' }}
                >
                  {applying ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                  Apply settings
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function KnobRow({
  knob,
  value,
  editable,
  expanded,
  onToggle,
  onChange,
}: {
  knob: Knob;
  value: number;
  editable: boolean;
  expanded: boolean;
  onToggle: () => void;
  onChange: (value: number) => void;
}) {
  const moved = Math.abs(value - knob.default) > 1e-9;
  const tighter = (knob.stricter === 'up') === (value > knob.default);

  return (
    <div className="border-t first:border-t-0" style={{ borderColor: 'var(--brand-border)' }}>
      <div className="flex items-center gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="flex-1 min-w-0 flex items-center gap-2 text-left"
        >
          <span className="text-sm truncate">{knob.label}</span>
          <ChevronDown
            className="w-3 h-3 flex-shrink-0 transition-transform duration-200"
            style={{ transform: expanded ? 'rotate(180deg)' : 'none', color: 'var(--brand-secondary-text)' }}
          />
        </button>

        {moved && (
          <span
            className="text-[10px] px-1.5 py-0.5 rounded flex-shrink-0 hidden sm:inline"
            style={{
              background: tighter ? 'hsl(6 86% 39% / 0.1)' : 'hsl(50 80% 55% / 0.25)',
              color: tighter ? 'var(--brand-deep-red)' : 'hsl(35 72% 30%)',
            }}
          >
            {tighter ? 'stricter' : 'looser'}
          </span>
        )}

        <span
          className="text-sm font-semibold w-16 text-right flex-shrink-0"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {formatValue(knob.unit, value)}
        </span>
      </div>

      {editable && (
        <div className="px-4 pb-3 flex items-center gap-3">
          <input
            type="range"
            min={knob.minimum}
            max={knob.maximum}
            step={knob.step}
            value={value}
            onChange={(e) => onChange(Number(e.target.value))}
            aria-label={knob.label}
            className="flex-1 accent-current"
            style={{ accentColor: 'var(--brand-deep-red)' }}
          />
          <span className="text-[10px] flex-shrink-0" style={{ color: 'var(--brand-secondary-text)' }}>
            baseline {formatValue(knob.unit, knob.default)}
          </span>
        </div>
      )}

      {expanded && (
        <div className="px-4 pb-3 space-y-2 text-xs" style={{ maxWidth: '72ch' }}>
          <p style={{ color: 'var(--brand-secondary-text)' }}>{knob.rationale}</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="p-2.5 rounded-lg" style={{ background: 'var(--brand-warm-white)' }}>
              <div className="font-semibold mb-1">Raise it</div>
              <p>{knob.raising}</p>
            </div>
            <div className="p-2.5 rounded-lg" style={{ background: 'var(--brand-warm-white)' }}>
              <div className="font-semibold mb-1">Lower it</div>
              <p>{knob.lowering}</p>
            </div>
          </div>
          <div style={{ color: 'var(--brand-secondary-text)' }}>
            Moves: {knob.affects.join(', ')}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function ImpactPanel({ impact, loading }: { impact: Impact | null; loading: boolean }) {
  return (
    <section
      className="p-4 rounded-xl border"
      style={{ borderColor: 'var(--brand-deep-red)', background: 'hsl(6 86% 39% / 0.03)' }}
    >
      <h3 className="text-sm font-semibold mb-1">What this would change</h3>

      {loading && !impact ? (
        <div className="flex items-center gap-2 text-xs py-2" style={{ color: 'var(--brand-secondary-text)' }}>
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          Replaying your cases against these settings
        </div>
      ) : !impact ? (
        <p className="text-xs" style={{ color: 'var(--brand-secondary-text)' }}>
          Preview unavailable.
        </p>
      ) : (
        <>
          <p className="text-xs mb-3" style={{ color: 'var(--brand-secondary-text)' }}>
            Replayed over {impact.cases_considered} appraised{' '}
            {impact.cases_considered === 1 ? 'case' : 'cases'} on this desk. Overall this profile is{' '}
            {impact.direction.summary}.
          </p>

          {impact.cases_changed === 0 ? (
            <p className="text-sm">
              No case on the desk changes outcome. The difference would show on future applications.
            </p>
          ) : (
            <>
              <div className="flex gap-5 mb-3 text-sm flex-wrap">
                <Stat label="recommendations move" value={impact.totals.decision_changes} />
                <Stat label="grades move" value={impact.totals.grade_changes} />
                <Stat label="amounts move" value={impact.totals.amount_changes} />
                {impact.net_amount_change !== 0 && (
                  <div>
                    <div className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {shortMoney(impact.net_amount_change)}
                    </div>
                    <div className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                      total sanctionable
                    </div>
                  </div>
                )}
              </div>

              <ul className="space-y-1.5">
                {impact.changes.map((change) => (
                  <li key={change.case_id} className="text-xs flex items-baseline gap-2 flex-wrap">
                    <span className="font-medium">{change.business_name || change.case_id}</span>
                    {change.decision_to && (
                      <span style={{ color: 'var(--brand-secondary-text)' }}>
                        {DECISION_LABEL[change.decision_from ?? ''] ?? change.decision_from} to{' '}
                        {DECISION_LABEL[change.decision_to] ?? change.decision_to}
                      </span>
                    )}
                    {change.grade_to && (
                      <span style={{ color: 'var(--brand-secondary-text)' }}>
                        grade {change.grade_from} to {change.grade_to}
                      </span>
                    )}
                    {change.amount_to !== null && (
                      <span style={{ color: 'var(--brand-secondary-text)', fontVariantNumeric: 'tabular-nums' }}>
                        {shortMoney((change.amount_to ?? 0) - (change.amount_from ?? 0))}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}

          <p className="text-[11px] mt-3" style={{ color: 'var(--brand-secondary-text)' }}>
            {impact.limitations[0]} {impact.limitations[1]}
          </p>
        </>
      )}
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      <div className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
        {label}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------

function GradingPanel({
  grading,
  knobByKey,
  values,
}: {
  grading: GradingLadder;
  knobByKey: Map<string, Knob>;
  values: Record<string, number>;
}) {
  const bandKeys: Array<[string, string]> = [
    ['A', 'grade_band_a'],
    ['B', 'grade_band_b'],
    ['C', 'grade_band_c'],
  ];

  return (
    <div className="mt-3 p-4 rounded-xl border space-y-4" style={{ borderColor: 'var(--brand-border)' }}>
      {/* What each case can actually score, given how many rules run. This is
          the honest version: with three rules a pass rate can only land on
          four values, so some letters may be out of reach. */}
      <div>
        <div className="text-xs font-semibold mb-2">Every outcome a case can reach</div>
        <div className="flex gap-2 flex-wrap">
          {grading.outcomes.map((outcome) => (
            <div
              key={outcome.passed}
              className="px-3 py-2 rounded-lg border text-center"
              style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-warm-white)' }}
            >
              <div className="text-lg font-semibold leading-none" style={{ color: 'var(--brand-deep-red)' }}>
                {outcome.grade}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                {outcome.passed} of {outcome.of} pass
              </div>
            </div>
          ))}
        </div>
      </div>

      {grading.unreachable_grades.length > 0 && (
        <div className="flex items-start gap-2 text-xs p-2.5 rounded-lg" style={{ background: 'hsl(50 80% 55% / 0.18)' }}>
          <AlertTriangle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" style={{ color: 'hsl(35 72% 30%)' }} />
          <span>
            Grade {grading.unreachable_grades.join(' and ')} cannot occur with {grading.rule_count} checks
            running, because no combination of passes lands in that band. Move the thresholds below, or add a
            policy rule, if you want {grading.unreachable_grades.length === 1 ? 'it' : 'them'} to be reachable.
          </span>
        </div>
      )}

      <div>
        <div className="text-xs font-semibold mb-2">Thresholds</div>
        <div className="space-y-1">
          {bandKeys.map(([grade, key]) => {
            const knob = knobByKey.get(key);
            if (!knob) return null;
            return (
              <div key={key} className="flex items-center justify-between text-xs">
                <span>
                  Grade {grade} from {Math.round(values[key] * 100)}% of checks passing
                </span>
                <span style={{ color: 'var(--brand-secondary-text)' }}>
                  baseline {Math.round(knob.default * 100)}%
                </span>
              </div>
            );
          })}
          <div className="flex items-center justify-between text-xs">
            <span>Grade D below that</span>
          </div>
        </div>
      </div>

      <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
        The grade is recorded on the case when it is appraised, alongside the profile it was judged under.
        It summarises policy compliance; it is not a sanction and does not set the amount.
      </p>
    </div>
  );
}
