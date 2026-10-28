import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronUp,
  Loader2,
  Lock,
  RotateCcw,
  Scale,
  Shield,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { DeskApiError, deskFetch } from './deskApi';
import { ThresholdGrid } from './policy/ThresholdGrid';
import { ChangeSummary, ImpactDrawer } from './policy/ImpactDrawer';
import { GradingPanel } from './policy/GradingPanel';
import { HistoryPanel } from './policy/HistoryPanel';
import { PolicyDocument } from './policy/PolicyDocument';
import {
  type ChangeBriefing,
  type ConfigPayload,
  type PreviewPayload,
  type Template,
  type ValidationError,
  timeAgo,
} from './policy/types';

// ---------------------------------------------------------------------------
// Financial policy console.
//
// The thresholds every agent judges a case against: the debt-service floor,
// the working-capital multiples, the statement-coverage bar, the grade bands.
// The backend stamps the chosen profile and its version onto each case when
// analysis starts, so an appraisal records the appetite it was judged against
// and later policy changes cannot re-score completed work.
//
// Layout is one column at a readable size, with controls two-up on wide
// screens. The earlier two-column split put consequences in a side rail that
// ran taller than the controls beside it, so scrolling down left a large empty
// area on the left. Consequences now live in a drawer on the save bar: they
// are only relevant while a change is pending, and attaching them there means
// they take no space the rest of the time and need no scrolling to reach.
//
// Three rules this screen holds to:
//   * Nothing applies until Save.
//   * Permission is enforced server-side, not by hiding buttons.
//   * Formulas are not configurable here, only the lines figures are judged
//     against. utils/msme_calculations.py keeps its definitions.
// ---------------------------------------------------------------------------

const TEMPLATE_ICON: Record<string, typeof Shield> = {
  conservative: Shield,
  balanced: Scale,
  growth: TrendingUp,
};

export function AgentConfiguration() {
  const [data, setData] = useState<ConfigPayload | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  /** The candidate profile. Null means "showing exactly what is in force". */
  const [draft, setDraft] = useState<{ template: string; values: Record<string, number> } | null>(null);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [saveErrors, setSaveErrors] = useState<ValidationError[]>([]);
  const [applying, setApplying] = useState(false);
  const [saved, setSaved] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [briefing, setBriefing] = useState<ChangeBriefing | null>(null);
  const [briefingLoading, setBriefingLoading] = useState(false);

  const load = useCallback(async () => {
    try {
      setData(await deskFetch<ConfigPayload>('/desk/risk-profile'));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load configuration');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Activating a policy document adopts its thresholds into the profile, so
  // the sliders on this page are stale the moment that happens.
  useEffect(() => {
    const onActivated = () => void load();
    window.addEventListener('msme:policy-activated', onActivated);
    return () => window.removeEventListener('msme:policy-activated', onActivated);
  }, [load]);

  const activeValues = data?.active.values ?? null;
  const candidateValues = draft?.values ?? activeValues;
  const selectedTemplate = draft?.template ?? data?.active.template ?? 'balanced';
  const canEdit = data?.can_edit ?? false;

  const dirty = useMemo(() => {
    if (!draft || !activeValues) return false;
    return Object.keys(activeValues).some(
      (key) => Math.abs((draft.values[key] ?? 0) - activeValues[key]) > 1e-9,
    );
  }, [draft, activeValues]);

  // Debounced: the preview joins the live rule document and replays stored
  // cases server-side, so it must not fire on every slider tick.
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
    }, 300);
    return () => {
      if (previewTimer.current) window.clearTimeout(previewTimer.current);
    };
  }, [dirty, candidateValues]);

  const errors: ValidationError[] = useMemo(
    () => [...(preview?.errors ?? []), ...saveErrors],
    [preview?.errors, saveErrors],
  );
  const blocked = errors.length > 0;

  // The plain-language briefing. Fired only once the deterministic preview has
  // landed and is clean, because the model is given those computed figures to
  // phrase — asking before they exist would mean asking it to speculate. The
  // backend caches by fingerprint, so settling on a value already seen is free.
  const changedKey = preview?.affected.changed_knobs.length ?? 0;
  const briefingValues = !blocked && changedKey > 0 ? preview?.values : undefined;
  useEffect(() => {
    if (!briefingValues) {
      setBriefing(null);
      return;
    }
    let abandoned = false;
    setBriefingLoading(true);
    deskFetch<ChangeBriefing>('/desk/risk-profile/summary', {
      method: 'POST',
      body: JSON.stringify({ values: briefingValues }),
    })
      .then((result) => {
        if (!abandoned) setBriefing(result);
      })
      .catch(() => {
        if (!abandoned) setBriefing(null);
      })
      .finally(() => {
        if (!abandoned) setBriefingLoading(false);
      });
    return () => {
      abandoned = true;
    };
  }, [briefingValues]);

  const pickTemplate = (template: Template) => {
    setSaved(null);
    setSaveErrors([]);
    setDraft({ template: template.id, values: { ...template.values } });
  };

  const startCustom = () => {
    setSaved(null);
    setDraft({ template: 'custom', values: { ...(candidateValues || {}) } });
  };

  const setKnob = (key: string, value: number) => {
    setSaved(null);
    setSaveErrors((previous) => previous.filter((e) => e.field !== key));
    setDraft((previous) => ({
      template: 'custom',
      values: { ...(previous?.values ?? activeValues ?? {}), [key]: value },
    }));
  };

  const resetKnob = (key: string) => {
    const knob = data?.knobs.find((k) => k.key === key);
    if (knob) setKnob(key, knob.default);
  };

  const discard = () => {
    setDraft(null);
    setPreview(null);
    setSaveErrors([]);
    setSaved(null);
    setNote('');
    setDrawerOpen(false);
  };

  const save = async () => {
    if (!draft) return;
    setApplying(true);
    setSaveErrors([]);
    try {
      const result = await deskFetch<{ active: { version: number } }>('/desk/risk-profile', {
        method: 'PUT',
        body: JSON.stringify({ template: draft.template, values: draft.values, note }),
      });
      await load();
      setDraft(null);
      setPreview(null);
      setNote('');
      setDrawerOpen(false);
      setSaved(result.active.version);
    } catch (err) {
      // A 422 carries one entry per offending field so markers land on the
      // exact inputs; a 403 arrives as a single message with no field.
      const detail = err instanceof DeskApiError ? err.detail : null;
      const message = err instanceof Error ? err.message : 'Could not save';
      setSaveErrors(
        Array.isArray(detail) && detail.length > 0
          ? (detail as ValidationError[])
          : [{ field: null, message }],
      );
    } finally {
      setApplying(false);
    }
  };

  if (loadError && !data) {
    return (
      <div className="p-4 rounded-lg border text-sm" style={{ borderColor: 'var(--brand-border)' }}>
        <div className="flex items-center gap-2 mb-1" style={{ color: 'var(--brand-deep-red)' }}>
          <AlertTriangle className="w-4 h-4" />
          Configuration could not be loaded
        </div>
        <p style={{ color: 'var(--brand-secondary-text)' }}>{loadError}</p>
        <button type="button" onClick={() => void load()} className="mt-2 text-sm font-medium underline">
          Try again
        </button>
      </div>
    );
  }

  if (!data || !candidateValues || !activeValues) {
    return (
      <div className="flex items-center gap-2 p-4 text-sm" style={{ color: 'var(--brand-secondary-text)' }}>
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading configuration
      </div>
    );
  }

  const knobs = preview?.knobs ?? data.knobs;
  const grading = preview?.grading ?? data.grading;
  const isCustom = selectedTemplate === 'custom';
  const generalError = errors.find((e) => !e.field);
  const changedCount = preview?.affected.changed_knobs.length ?? 0;

  return (
    <div style={{ paddingBottom: dirty || saved !== null ? '7rem' : '2rem' }}>
      {/* --- What is in force ------------------------------------------- */}
      <div
        className="flex items-center justify-between gap-4 flex-wrap mb-5 pb-3 border-b"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div className="flex items-center gap-x-6 gap-y-1 flex-wrap text-[12.5px]">
          <Meta label="Policy" value={`v${data.active.version}`} />
          <Meta label="Posture" value={data.active.template} capitalize />
          <Meta label="Rules" value={data.policy_version ?? 'unknown'} />
          <Meta
            label="Updated"
            value={
              data.active.updated_by
                ? `${timeAgo(data.active.updated_at)} by ${data.active.updated_by}`
                : 'never'
            }
          />
        </div>

        {!canEdit && (
          <div
            className="flex items-center gap-1.5 text-[12px] px-2.5 py-1 rounded"
            style={{ background: 'hsl(50 80% 55% / 0.2)', color: 'hsl(35 72% 30%)' }}
          >
            <Lock className="w-3.5 h-3.5" />
            Read-only · {data.permission_note}
          </div>
        )}
      </div>

      <div className="space-y-7">
        {/* --- Posture -------------------------------------------------- */}
        <section>
          <h3 className="text-[15px] font-semibold mb-3">Lending posture</h3>

          <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
            {data.templates.map((template) => {
              const Icon = TEMPLATE_ICON[template.id] ?? Scale;
              const selected = selectedTemplate === template.id;
              return (
                <PostureCard
                  key={template.id}
                  icon={Icon}
                  name={template.name}
                  summary={template.summary}
                  selected={selected}
                  inForce={data.active.template === template.id}
                  disabled={!canEdit}
                  onClick={() => pickTemplate(template)}
                />
              );
            })}
            <PostureCard
              icon={Sparkles}
              name="Custom"
              summary="Set each threshold yourself."
              selected={isCustom}
              inForce={data.active.template === 'custom'}
              disabled={!canEdit}
              dashed
              onClick={startCustom}
            />
          </div>
        </section>

        {/* --- Thresholds ---------------------------------------------- */}
        <section>
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <h3 className="text-[15px] font-semibold">Thresholds</h3>
            <span className="text-[12px]" style={{ color: 'var(--brand-secondary-text)' }}>
              Drag, or type an exact figure
            </span>
          </div>

          <ThresholdGrid
            knobs={knobs}
            groups={data.groups.filter((g) => g !== 'Grading')}
            values={candidateValues}
            baseline={activeValues}
            errors={errors}
            editable={canEdit}
            onChange={setKnob}
            onResetKnob={resetKnob}
          />
        </section>

        {/* --- Grading -------------------------------------------------- */}
        <section>
          <h3 className="text-[15px] font-semibold mb-3">Credit grade</h3>
          <GradingPanel
            grading={grading}
            knobs={knobs}
            values={candidateValues}
            editable={canEdit}
            errors={errors}
            onChange={setKnob}
          />
        </section>

        {/* --- The rule document the policy agent runs ------------------ */}
        <section className="pt-5 border-t" style={{ borderColor: 'var(--brand-border)' }}>
          <div className="flex items-baseline justify-between gap-3 mb-3">
            <h3 className="text-[15px] font-semibold">Policy document</h3>
            <span className="text-[12px]" style={{ color: 'var(--brand-secondary-text)' }}>
              The rules the credit policy agent executes
            </span>
          </div>
          <PolicyDocument />
        </section>

        {/* --- History (closed) ---------------------------------------- */}
        <section className="pt-1 border-t" style={{ borderColor: 'var(--brand-border)' }}>
          <HistoryPanel history={data.history} knobs={knobs} />
        </section>
      </div>

      {/* --- Save bar, with the impact drawer above it ----------------- */}
      {(dirty || saved !== null) && (
        <div
          className="fixed bottom-0 left-0 right-0 z-30 border-t"
          style={{
            borderColor: blocked ? 'var(--brand-deep-red)' : 'var(--brand-border)',
            background: 'var(--brand-card-white)',
            boxShadow: '0 -6px 20px hsl(6 30% 20% / 0.08)',
          }}
        >
          {/* Drawer: open on demand, so the bar stays one line by default. */}
          {drawerOpen && !blocked && saved === null && (
            <div
              className="px-5 py-3 border-b max-h-[40vh] overflow-y-auto"
              style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-warm-white)' }}
            >
              <div className="max-w-[1500px] mx-auto">
                <ImpactDrawer
                  affected={preview?.affected ?? null}
                  impact={preview?.impact ?? null}
                  briefing={briefing}
                  briefingLoading={briefingLoading}
                  loading={previewing}
                  blocked={blocked}
                />
              </div>
            </div>
          )}

          <div className="px-5 py-2.5">
            <div className="flex items-center justify-between gap-3 flex-wrap max-w-[1500px] mx-auto">
              {saved !== null ? (
                <div className="flex items-center gap-2 text-[13.5px]">
                  <Check className="w-4 h-4" style={{ color: 'var(--brand-sage-green)' }} />
                  Saved as policy v{saved}. New cases use it; appraised cases are unchanged.
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    {blocked ? (
                      <div className="flex items-center gap-2 text-[13px] min-w-0">
                        <AlertTriangle
                          className="w-4 h-4 flex-shrink-0"
                          style={{ color: 'var(--brand-deep-red)' }}
                        />
                        <span className="truncate" style={{ color: 'var(--brand-deep-red)' }}>
                          {generalError?.message
                            ?? `${errors.length} ${errors.length === 1 ? 'value needs' : 'values need'} fixing`}
                        </span>
                      </div>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setDrawerOpen((v) => !v)}
                          aria-expanded={drawerOpen}
                          className="flex items-center gap-2 text-[13px] flex-shrink-0 px-2 py-1 -ml-2 rounded hover:bg-primary/5"
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ background: 'var(--brand-deep-red)' }}
                          />
                          <span className="font-medium">
                            {changedCount} unsaved {changedCount === 1 ? 'change' : 'changes'}
                          </span>
                          <span style={{ color: 'var(--brand-secondary-text)' }}>
                            {drawerOpen ? 'Hide impact' : 'See impact'}
                          </span>
                          <ChevronUp
                            className="w-3.5 h-3.5 transition-transform duration-200"
                            style={{
                              transform: drawerOpen ? 'rotate(180deg)' : 'none',
                              color: 'var(--brand-secondary-text)',
                            }}
                          />
                        </button>
                        <span className="hidden lg:block min-w-0">
                          <ChangeSummary affected={preview?.affected ?? null} />
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-2 flex-shrink-0">
                    <input
                      type="text"
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      placeholder="Reason (recorded)"
                      maxLength={120}
                      aria-label="Reason for this change"
                      className="text-[13px] px-2.5 py-1.5 rounded border w-40 sm:w-56"
                      style={{ borderColor: 'var(--brand-border)' }}
                    />
                    <button
                      type="button"
                      onClick={discard}
                      className="flex items-center gap-1.5 text-[13px] px-3 py-1.5 rounded border"
                      style={{ borderColor: 'var(--brand-border)' }}
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Discard
                    </button>
                    <button
                      type="button"
                      onClick={() => void save()}
                      disabled={applying || blocked || !canEdit}
                      className="flex items-center gap-1.5 text-[13px] font-medium px-4 py-1.5 rounded text-white disabled:opacity-50"
                      style={{ background: 'var(--brand-deep-red)' }}
                    >
                      {applying ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Check className="w-3.5 h-3.5" />
                      )}
                      Save
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------

function PostureCard({
  icon: Icon,
  name,
  summary,
  selected,
  inForce,
  disabled,
  dashed,
  onClick,
}: {
  icon: typeof Shield;
  name: string;
  summary: string;
  selected: boolean;
  inForce: boolean;
  disabled: boolean;
  dashed?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-pressed={selected}
      className={`text-left p-3 rounded-lg border-2 transition-colors disabled:cursor-not-allowed ${
        dashed ? 'border-dashed' : ''
      }`}
      style={{
        borderColor: selected ? 'var(--brand-deep-red)' : 'var(--brand-border)',
        background: selected ? 'hsl(6 86% 39% / 0.05)' : 'var(--brand-card-white)',
      }}
    >
      <div className="flex items-center gap-2 mb-1">
        <Icon
          className="w-4 h-4 flex-shrink-0"
          style={{ color: selected ? 'var(--brand-deep-red)' : 'var(--brand-secondary-text)' }}
        />
        <span className="text-[14px] font-semibold">{name}</span>
        {inForce && (
          <span
            className="ml-auto text-[10px] font-semibold px-1.5 py-0.5 rounded flex-shrink-0"
            style={{ background: 'var(--brand-sage-green)', color: '#000' }}
          >
            in force
          </span>
        )}
      </div>
      <p className="text-[12px] leading-snug" style={{ color: 'var(--brand-secondary-text)' }}>
        {summary}
      </p>
    </button>
  );
}

function Meta({ label, value, capitalize }: { label: string; value: string; capitalize?: boolean }) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span style={{ color: 'var(--brand-secondary-text)' }}>{label}</span>
      <span className={`font-semibold ${capitalize ? 'capitalize' : ''}`}>{value}</span>
    </span>
  );
}
