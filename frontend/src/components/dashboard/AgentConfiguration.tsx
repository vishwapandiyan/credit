import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Loader2,
  Lock,
  RotateCcw,
  Scale,
  Shield,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { DeskApiError, deskFetch } from './deskApi';
import { ThresholdTable } from './policy/ThresholdTable';
import { ImpactPanel } from './policy/ImpactPanel';
import { GradingPanel } from './policy/GradingPanel';
import { HistoryPanel } from './policy/HistoryPanel';
import {
  type ConfigPayload,
  type PreviewPayload,
  type Template,
  type ValidationError,
  timeAgo,
} from './policy/types';

// ---------------------------------------------------------------------------
// Financial policy console.
//
// The numbers that decide outcomes on this desk — the debt-service floor, the
// working-capital multiples, the statement-coverage bar, the grade bands —
// are set here and nowhere else. The backend (msme/risk_profile.py) stamps the
// chosen profile and its configuration version onto every case when analysis
// starts, so an appraisal permanently records the appetite it was judged
// against and moving policy later cannot re-score completed work.
//
// Layout: settings on the left, consequences on the right. An administrator
// changing a threshold wants to see what it reaches without leaving the
// control they are holding, and the two-column split is what makes the impact
// panel visible at the same time as the input.
//
// Three rules this screen holds to:
//
//   * Nothing applies until Save. A control that silently re-prices risk the
//     moment it is touched would be indefensible.
//   * Permission is enforced server-side, not by hiding buttons. When the
//     signed-in officer is not a policy administrator the console says so and
//     renders read-only, and the API would refuse the write regardless.
//   * Formulas are not configurable here. A profile moves the line a figure is
//     judged against; utils/msme_calculations.py keeps its definitions.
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

  const [review, setReview] = useState<{ review: string | null; source: string; error?: string } | null>(null);
  const [reviewing, setReviewing] = useState(false);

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

  // The preview is a server-side replay plus a real join against the rule
  // document, so it is debounced rather than fired on every keystroke.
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

  // Server-side validation drives the field markers. Errors raised by a
  // rejected save are merged in so a 422 lands on the offending input.
  const errors: ValidationError[] = useMemo(
    () => [...(preview?.errors ?? []), ...saveErrors],
    [preview?.errors, saveErrors],
  );
  const blocked = errors.length > 0;

  const pickTemplate = (template: Template) => {
    setReview(null);
    setSaved(null);
    setSaveErrors([]);
    setDraft({ template: template.id, values: { ...template.values } });
  };

  const startCustom = () => {
    setReview(null);
    setSaved(null);
    setDraft({ template: 'custom', values: { ...(candidateValues || {}) } });
  };

  const setKnob = (key: string, value: number) => {
    setReview(null);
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
    setReview(null);
    setSaveErrors([]);
    setSaved(null);
    setNote('');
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
      setSaved(result.active.version);
    } catch (err) {
      // A 422 carries one entry per offending field, so the markers land on
      // the exact inputs rather than as one opaque banner. A 403 (not a policy
      // administrator) arrives as a single message with no field.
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

  // The one model call on this screen, pressed deliberately. Per-setting
  // effects are authored copy and the impact figures are computed, so a model
  // is only warranted for whether a hand-built combination contradicts itself.
  const runReview = async () => {
    if (!candidateValues) return;
    setReviewing(true);
    try {
      setReview(
        await deskFetch<{ review: string | null; source: string; error?: string }>(
          '/desk/risk-profile/review',
          { method: 'POST', body: JSON.stringify({ values: candidateValues }) },
        ),
      );
    } catch (err) {
      setReview({
        review: null,
        source: 'unavailable',
        error: err instanceof Error ? err.message : 'Review failed',
      });
    } finally {
      setReviewing(false);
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
        <button type="button" onClick={() => void load()} className="mt-2 text-xs font-medium underline">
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

  return (
    <div className="pb-20">
      {/* --- Policy header: what is in force right now ------------------- */}
      <div
        className="flex items-center justify-between gap-4 flex-wrap mb-4 pb-3 border-b"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        <div className="flex items-center gap-x-5 gap-y-1 flex-wrap text-[11px]">
          <Meta label="Rule document" value={data.policy_version ?? 'unknown'} mono />
          <Meta label="Configuration" value={`v${data.active.version}`} />
          <Meta label="Posture" value={data.active.template} capitalize />
          <Meta
            label="Last changed"
            value={
              data.active.updated_by
                ? `${timeAgo(data.active.updated_at)} by ${data.active.updated_by}`
                : 'shipped defaults'
            }
          />
        </div>

        {!canEdit && (
          <div
            className="flex items-center gap-1.5 text-[11px] px-2 py-1 rounded"
            style={{ background: 'hsl(50 80% 55% / 0.2)', color: 'hsl(35 72% 30%)' }}
          >
            <Lock className="w-3 h-3" />
            Read-only
          </div>
        )}
      </div>

      {!canEdit && (
        <p className="text-[11px] mb-4" style={{ color: 'var(--brand-secondary-text)' }}>
          {data.permission_note}
        </p>
      )}

      {/* --- Two columns: controls left, consequences right -------------- */}
      <div className="grid gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7 space-y-4">
          {/* Posture */}
          <section>
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <h3 className="text-[13px] font-semibold">Lending posture</h3>
              <span className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                Applies to new analyses only
              </span>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {data.templates.map((template) => {
                const Icon = TEMPLATE_ICON[template.id] ?? Scale;
                const selected = selectedTemplate === template.id;
                const inForce = data.active.template === template.id;
                return (
                  <button
                    key={template.id}
                    type="button"
                    onClick={() => canEdit && pickTemplate(template)}
                    disabled={!canEdit}
                    aria-pressed={selected}
                    className="relative text-left p-2.5 rounded-lg border transition-colors disabled:cursor-not-allowed"
                    style={{
                      borderColor: selected ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                      background: selected ? 'hsl(6 86% 39% / 0.05)' : 'var(--brand-card-white)',
                      // Selection reads from the whole left edge, so it is
                      // unambiguous without thickening every border.
                      boxShadow: selected ? 'inset 3px 0 0 0 var(--brand-deep-red)' : undefined,
                    }}
                  >
                    <div className="flex items-center gap-1.5 mb-1">
                      <Icon
                        className="w-3.5 h-3.5 flex-shrink-0"
                        style={{ color: selected ? 'var(--brand-deep-red)' : 'var(--brand-secondary-text)' }}
                      />
                      <span className="text-[13px] font-semibold">{template.name}</span>
                      {inForce && (
                        <span
                          className="ml-auto text-[9px] font-semibold px-1 py-0.5 rounded"
                          style={{ background: 'var(--brand-sage-green)', color: '#000' }}
                        >
                          in force
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] leading-snug" style={{ color: 'var(--brand-secondary-text)' }}>
                      {template.summary}
                    </p>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => canEdit && startCustom()}
                disabled={!canEdit}
                aria-pressed={isCustom}
                className="text-left p-2.5 rounded-lg border border-dashed transition-colors disabled:cursor-not-allowed sm:col-span-2"
                style={{
                  borderColor: isCustom ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                  background: isCustom ? 'hsl(6 86% 39% / 0.05)' : 'transparent',
                  boxShadow: isCustom ? 'inset 3px 0 0 0 var(--brand-deep-red)' : undefined,
                }}
              >
                <div className="flex items-center gap-1.5 mb-0.5">
                  <Sparkles
                    className="w-3.5 h-3.5 flex-shrink-0"
                    style={{ color: isCustom ? 'var(--brand-deep-red)' : 'var(--brand-secondary-text)' }}
                  />
                  <span className="text-[13px] font-semibold">Custom</span>
                  {data.active.template === 'custom' && (
                    <span
                      className="ml-auto text-[9px] font-semibold px-1 py-0.5 rounded"
                      style={{ background: 'var(--brand-sage-green)', color: '#000' }}
                    >
                      in force
                    </span>
                  )}
                </div>
                <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                  Enter each threshold directly. Validated against the permitted range and against
                  the other settings.
                </p>
              </button>
            </div>
          </section>

          {/* Thresholds */}
          <section>
            <div className="flex items-baseline justify-between gap-3 mb-2">
              <h3 className="text-[13px] font-semibold">Policy thresholds</h3>
              <span className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                Select a row for what moving it does
              </span>
            </div>

            <ThresholdTable
              knobs={knobs}
              groups={data.groups.filter((g) => g !== 'Grading')}
              values={candidateValues}
              baseline={activeValues}
              errors={errors}
              editable={canEdit}
              onChange={setKnob}
              onResetKnob={resetKnob}
            />

            {canEdit && isCustom && (
              <div className="mt-2 flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void runReview()}
                  disabled={reviewing || blocked}
                  className="flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded border transition-colors disabled:opacity-50"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  {reviewing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  Check for contradictions
                </button>
                <span className="text-[10px]" style={{ color: 'var(--brand-secondary-text)' }}>
                  The only step on this screen that asks a model
                </span>
              </div>
            )}

            {review && (
              <div className="mt-2 p-2.5 rounded text-[11px]" style={{ background: 'hsl(6 86% 39% / 0.05)' }}>
                {review.review ? (
                  <>
                    <p>{review.review}</p>
                    <p className="text-[10px] mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                      {review.source === 'model'
                        ? 'Model-written. Advisory only; it changes nothing.'
                        : 'Standard guidance for this posture.'}
                    </p>
                  </>
                ) : (
                  <p style={{ color: 'var(--brand-secondary-text)' }}>{review.error}</p>
                )}
              </div>
            )}
          </section>
        </div>

        {/* Right column: what the change reaches. */}
        <div className="xl:col-span-5 space-y-4">
          <ImpactPanel
            affected={preview?.affected ?? null}
            impact={preview?.impact ?? null}
            loading={previewing}
            blocked={blocked}
          />

          <GradingPanel
            grading={grading}
            knobs={knobs}
            values={candidateValues}
            editable={canEdit && isCustom}
            errors={errors}
            onChange={setKnob}
          />

          <HistoryPanel history={data.history} knobs={knobs} />
        </div>
      </div>

      {/* --- Sticky commit footer --------------------------------------- */}
      {(dirty || saved !== null) && (
        <div
          className="fixed bottom-0 left-0 right-0 z-30 px-4 py-2.5 border-t"
          style={{
            borderColor: blocked ? 'var(--brand-deep-red)' : 'var(--brand-border)',
            background: 'var(--brand-card-white)',
            boxShadow: '0 -4px 16px hsl(6 30% 20% / 0.06)',
          }}
        >
          <div className="flex items-center justify-between gap-3 flex-wrap max-w-[1600px] mx-auto">
            {saved !== null ? (
              <div className="flex items-center gap-2 text-[13px]">
                <Check className="w-4 h-4" style={{ color: 'var(--brand-sage-green)' }} />
                Saved as configuration v{saved}. New analyses use it; appraised cases are unchanged.
              </div>
            ) : (
              <>
                <div className="flex items-center gap-2 text-[12px] min-w-0">
                  {blocked ? (
                    <>
                      <AlertTriangle className="w-4 h-4 flex-shrink-0" style={{ color: 'var(--brand-deep-red)' }} />
                      <span style={{ color: 'var(--brand-deep-red)' }}>
                        {generalError?.message
                          ?? `${errors.length} ${errors.length === 1 ? 'value needs' : 'values need'} fixing`}
                      </span>
                    </>
                  ) : (
                    <>
                      <span
                        className="w-1.5 h-1.5 rounded-full flex-shrink-0"
                        style={{ background: 'var(--brand-deep-red)' }}
                      />
                      <span>
                        <span className="font-medium">
                          {preview?.affected.changed_knobs.length ?? 0} unsaved
                        </span>{' '}
                        <span style={{ color: 'var(--brand-secondary-text)' }}>
                          · would become v{data.active.version + 1}
                        </span>
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2 flex-1 sm:flex-none justify-end">
                  <input
                    type="text"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    placeholder="Reason for this change (recorded)"
                    maxLength={120}
                    aria-label="Reason for this change"
                    className="text-[12px] px-2 py-1.5 rounded border w-full sm:w-64"
                    style={{ borderColor: 'var(--brand-border)' }}
                  />
                  <button
                    type="button"
                    onClick={discard}
                    className="flex items-center gap-1.5 text-[12px] px-2.5 py-1.5 rounded border flex-shrink-0"
                    style={{ borderColor: 'var(--brand-border)' }}
                  >
                    <RotateCcw className="w-3 h-3" />
                    Discard
                  </button>
                  <button
                    type="button"
                    onClick={() => void save()}
                    disabled={applying || blocked || !canEdit}
                    className="flex items-center gap-1.5 text-[12px] font-medium px-3 py-1.5 rounded text-white flex-shrink-0 disabled:opacity-50"
                    style={{ background: 'var(--brand-deep-red)' }}
                  >
                    {applying ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                    Save policy
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Meta({
  label,
  value,
  mono,
  capitalize,
}: {
  label: string;
  value: string;
  mono?: boolean;
  capitalize?: boolean;
}) {
  return (
    <span className="flex items-baseline gap-1.5">
      <span style={{ color: 'var(--brand-secondary-text)' }}>{label}</span>
      <span
        className={`font-semibold ${capitalize ? 'capitalize' : ''}`}
        style={mono ? { fontFamily: 'ui-monospace, monospace', fontSize: '10.5px' } : undefined}
      >
        {value}
      </span>
    </span>
  );
}
