import { ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import {
  type Affected,
  type Impact,
  DECISION_LABEL,
  formatValue,
  shortMoney,
} from './types';

// ---------------------------------------------------------------------------
// Policy impact.
//
// Three honest layers, in order of certainty:
//
//   1. Which policy checks get re-thresholded, and from what to what. Read
//      from the live rule document joined to the knob registry's real wiring
//      (msme/risk_profile.py::affected). This is fact, not estimate.
//   2. Which agents read the changed settings. Also fact.
//   3. What would happen to the cases already on the desk, by replaying each
//      one's stored figures through the same branch logic the appraisal agent
//      uses. Arithmetic over real files, with its limits stated.
//
// Nothing here is invented to fill the panel. When no setting has moved, the
// panel says so rather than showing a zeroed-out dashboard.
// ---------------------------------------------------------------------------

interface Props {
  affected: Affected | null;
  impact: Impact | null;
  loading: boolean;
  blocked: boolean;
}

export function ImpactPanel({ affected, impact, loading, blocked }: Props) {
  const moved = affected?.changed_knobs ?? [];

  if (!moved.length) {
    return (
      <Panel title="Policy impact">
        <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
          No threshold has moved. Change a value to see which checks and agents it reaches, and what
          it would do to the cases already on this desk.
        </p>
      </Panel>
    );
  }

  return (
    <Panel title="Policy impact">
      {/* 1. The settings themselves. */}
      <div className="space-y-1 mb-3">
        {moved.map((knob) => (
          <div key={knob.key} className="flex items-baseline justify-between gap-2 text-[11px]">
            <span className="truncate">{knob.label}</span>
            <span className="flex items-center gap-1 flex-shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
              <span style={{ color: 'var(--brand-secondary-text)' }}>
                {formatValue(knob.unit, knob.from)}
              </span>
              <ArrowRight className="w-2.5 h-2.5" style={{ color: 'var(--brand-secondary-text)' }} />
              <span className="font-semibold" style={{ color: 'var(--brand-deep-red)' }}>
                {formatValue(knob.unit, knob.to)}
              </span>
              <span
                className="text-[9px] px-1 rounded"
                style={{
                  background: knob.stricter ? 'hsl(6 86% 39% / 0.1)' : 'hsl(50 80% 55% / 0.3)',
                  color: knob.stricter ? 'var(--brand-deep-red)' : 'hsl(35 72% 30%)',
                }}
              >
                {knob.stricter ? 'tighter' : 'looser'}
              </span>
            </span>
          </div>
        ))}
      </div>

      {/* 2. Checks re-thresholded. */}
      {affected && affected.checks.length > 0 && (
        <Section label={`Policy ${affected.checks.length === 1 ? 'check' : 'checks'} re-thresholded`}>
          <div className="space-y-1.5">
            {affected.checks.map((check) => (
              <div
                key={check.rule_id}
                className="p-2 rounded text-[11px]"
                style={{ background: 'var(--brand-warm-white)' }}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <code className="font-semibold">{check.rule_id}</code>
                  {check.threshold_to && (
                    <span className="flex items-center gap-1 flex-shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      <span style={{ color: 'var(--brand-secondary-text)' }}>
                        {check.operator} {check.threshold_from}
                      </span>
                      <ArrowRight className="w-2.5 h-2.5" />
                      <span className="font-semibold" style={{ color: 'var(--brand-deep-red)' }}>
                        {check.operator} {check.threshold_to}
                      </span>
                    </span>
                  )}
                </div>
                <div className="mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
                  Tests {check.metric}
                  {check.severity ? ` · ${check.severity === 'fail' ? 'hard check' : check.severity}` : ''}
                </div>
                {check.gated && (
                  <div className="mt-0.5" style={{ color: 'hsl(35 72% 30%)' }}>
                    A coverage change can also stop this figure being computed, which registers as
                    missing rather than failed.
                  </div>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* 3. Agents that read the change. */}
      {affected && affected.agents.length > 0 && (
        <Section label="Agents affected">
          <div className="flex flex-wrap gap-1">
            {affected.agents.map((agent) => (
              <span
                key={agent.name}
                className="text-[10px] px-1.5 py-0.5 rounded border"
                style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
              >
                {agent.label}
              </span>
            ))}
          </div>
        </Section>
      )}

      {/* The separation that matters most on this screen. */}
      {affected && affected.formulas.length > 0 && (
        <div
          className="flex items-start gap-1.5 mt-3 p-2 rounded text-[10px]"
          style={{ background: 'hsl(78 35% 40% / 0.1)' }}
        >
          <ShieldCheck className="w-3 h-3 mt-0.5 flex-shrink-0" style={{ color: 'hsl(78 35% 28%)' }} />
          <span>
            {affected.formulas.join(', ')} keeps its definition. A profile moves the line a figure is
            judged against, never the arithmetic that produced it.
          </span>
        </div>
      )}

      {/* 4. Replay over real cases. */}
      <Section label="Cases on this desk">
        {blocked ? (
          <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
            Fix the values above to see the replay.
          </p>
        ) : loading && !impact ? (
          <div className="flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
            <Loader2 className="w-3 h-3 animate-spin" />
            Replaying
          </div>
        ) : !impact ? (
          <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
            Replay unavailable.
          </p>
        ) : impact.cases_changed === 0 ? (
          <p className="text-[11px]">
            None of the {impact.cases_considered} appraised{' '}
            {impact.cases_considered === 1 ? 'case' : 'cases'} changes outcome. The difference would
            show on new applications.
          </p>
        ) : (
          <>
            <div className="flex gap-4 mb-2">
              <Stat value={impact.totals.decision_changes} label="recommendations" />
              <Stat value={impact.totals.grade_changes} label="grades" />
              <Stat value={impact.totals.amount_changes} label="amounts" />
              {impact.net_amount_change !== 0 && (
                <Stat value={shortMoney(impact.net_amount_change)} label="net exposure" />
              )}
            </div>
            <div className="space-y-1">
              {impact.changes.slice(0, 6).map((change) => (
                <div key={change.case_id} className="text-[11px]">
                  <span className="font-medium">{change.business_name || change.case_id}</span>
                  {change.decision_to && (
                    <span style={{ color: 'var(--brand-secondary-text)' }}>
                      {' · '}
                      {DECISION_LABEL[change.decision_from ?? ''] ?? change.decision_from} to{' '}
                      {DECISION_LABEL[change.decision_to] ?? change.decision_to}
                    </span>
                  )}
                  {change.grade_to && (
                    <span style={{ color: 'var(--brand-secondary-text)' }}>
                      {' · '}grade {change.grade_from} to {change.grade_to}
                    </span>
                  )}
                  {change.amount_to !== null && (
                    <span style={{ color: 'var(--brand-secondary-text)', fontVariantNumeric: 'tabular-nums' }}>
                      {' · '}
                      {shortMoney((change.amount_to ?? 0) - (change.amount_from ?? 0))}
                    </span>
                  )}
                </div>
              ))}
              {impact.cases_changed > 6 && (
                <div className="text-[10px]" style={{ color: 'var(--brand-secondary-text)' }}>
                  and {impact.cases_changed - 6} more
                </div>
              )}
            </div>
            <p className="text-[10px] mt-2" style={{ color: 'var(--brand-secondary-text)' }}>
              {impact.limitations[0]} Recorded decisions are never altered.
            </p>
          </>
        )}
      </Section>
    </Panel>
  );
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      className="rounded-lg border p-3"
      style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
    >
      <h3 className="text-[12px] font-semibold mb-2">{title}</h3>
      {children}
    </section>
  );
}

function Section({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="mt-3 pt-2.5 border-t" style={{ borderColor: 'var(--brand-border)' }}>
      <div className="text-[10px] font-medium mb-1.5" style={{ color: 'var(--brand-secondary-text)' }}>
        {label}
      </div>
      {children}
    </div>
  );
}

function Stat({ value, label }: { value: number | string; label: string }) {
  return (
    <div>
      <div className="text-[13px] font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {value}
      </div>
      <div className="text-[10px]" style={{ color: 'var(--brand-secondary-text)' }}>
        {label}
      </div>
    </div>
  );
}
