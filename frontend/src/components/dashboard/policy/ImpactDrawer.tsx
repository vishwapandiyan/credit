import { ArrowRight, Loader2, Sparkles } from 'lucide-react';
import {
  type Affected,
  type ChangeBriefing,
  type Impact,
  DECISION_LABEL,
  formatValue,
  shortMoney,
} from './types';

// ---------------------------------------------------------------------------
// What the pending change does.
//
// Attached to the save footer rather than occupying a column. Nothing is
// pending most of the time, and a panel that sits there empty — or worse,
// showing zeroes — is what made the previous layout feel like filler.
//
// Three things, in order of certainty, and nothing else:
//   1. Which policy checks get re-thresholded, and from what to what.
//   2. Which agents read the changed settings.
//   3. What it does to the cases already appraised.
//
// All three are computed server-side from the live rule document and each
// case's stored figures (msme/risk_profile.py). None of it is illustrative.
// ---------------------------------------------------------------------------

export function ImpactDrawer({
  affected,
  impact,
  briefing,
  briefingLoading,
  loading,
  blocked,
}: {
  affected: Affected | null;
  impact: Impact | null;
  briefing: ChangeBriefing | null;
  briefingLoading: boolean;
  loading: boolean;
  blocked: boolean;
}) {
  if (blocked) {
    return (
      <p className="text-[12.5px] py-1" style={{ color: 'var(--brand-secondary-text)' }}>
        Fix the highlighted values to see what this change would do.
      </p>
    );
  }

  if (loading && !affected) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] py-1" style={{ color: 'var(--brand-secondary-text)' }}>
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Working it out
      </div>
    );
  }

  const checks = affected?.checks ?? [];
  const agents = affected?.agents ?? [];

  return (
    <>
      {/* The briefing leads. It is the thing an officer reads; the structured
          detail underneath is for checking it. The model is given the computed
          consequences and only phrases them, so it cannot disagree with the
          figures below. */}
      <div
        className="mb-3 pb-3 border-b"
        style={{ borderColor: 'var(--brand-border)' }}
      >
        {briefingLoading && !briefing?.summary ? (
          <div
            className="flex items-center gap-2 text-[13px]"
            style={{ color: 'var(--brand-secondary-text)' }}
          >
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Summarising what this does
          </div>
        ) : briefing?.summary ? (
          <div className="flex items-start gap-2.5">
            <Sparkles
              className="w-4 h-4 mt-0.5 flex-shrink-0"
              style={{ color: 'var(--brand-deep-red)' }}
            />
            <div>
              <p className="text-[13.5px]" style={{ maxWidth: '96ch', lineHeight: 1.55 }}>
                {briefing.summary}
              </p>
              <p className="text-[11px] mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                Written from the figures below. Advisory only; it decides nothing.
              </p>
            </div>
          </div>
        ) : briefing?.error ? (
          <p className="text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
            {briefing.error}
          </p>
        ) : null}
      </div>

      <ImpactDetail affected={affected} impact={impact} checks={checks} agents={agents} loading={loading} />
    </>
  );
}

function ImpactDetail({
  affected,
  impact,
  checks,
  agents,
  loading,
}: {
  affected: Affected | null;
  impact: Impact | null;
  checks: Affected['checks'];
  agents: Affected['agents'];
  loading: boolean;
}) {
  return (
    <div className="grid gap-5 md:grid-cols-3 py-1">
      {/* 1. Checks */}
      <div>
        <Heading>Policy checks re-thresholded</Heading>
        {checks.length === 0 ? (
          <p className="text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
            None. These settings change loan sizing or grading, not a check.
          </p>
        ) : (
          <div className="space-y-1.5">
            {checks.map((check) => (
              <div key={check.rule_id} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                <span className="truncate">{check.rule_id}</span>
                {check.threshold_to ? (
                  <span
                    className="flex items-center gap-1 flex-shrink-0 font-medium"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    <span style={{ color: 'var(--brand-secondary-text)' }}>{check.threshold_from}</span>
                    <ArrowRight className="w-3 h-3" style={{ color: 'var(--brand-secondary-text)' }} />
                    <span style={{ color: 'var(--brand-deep-red)' }}>{check.threshold_to}</span>
                  </span>
                ) : (
                  <span className="flex-shrink-0 text-[11.5px]" style={{ color: 'hsl(35 72% 30%)' }}>
                    may stop computing
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* 2. Agents */}
      <div>
        <Heading>Agents affected</Heading>
        {agents.length === 0 ? (
          <p className="text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
            None.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {agents.map((agent) => (
              <span
                key={agent.name}
                className="text-[11.5px] px-2 py-0.5 rounded-full border"
                style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-warm-white)' }}
              >
                {agent.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* 3. Replay */}
      <div>
        <Heading>Cases already appraised</Heading>
        {loading && !impact ? (
          <div className="flex items-center gap-1.5 text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            Replaying
          </div>
        ) : !impact ? (
          <p className="text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
            Replay unavailable.
          </p>
        ) : impact.cases_changed === 0 ? (
          <p className="text-[12.5px]">
            None of {impact.cases_considered} would change. The difference shows on new applications.
          </p>
        ) : (
          <>
            <p className="text-[12.5px] mb-1">
              <span className="font-semibold">
                {impact.cases_changed} of {impact.cases_considered}
              </span>{' '}
              would come out differently
              {impact.net_amount_change !== 0 && (
                <>
                  {', '}
                  <span className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {shortMoney(impact.net_amount_change)}
                  </span>{' '}
                  exposure
                </>
              )}
              .
            </p>
            <div className="space-y-0.5">
              {impact.changes.slice(0, 3).map((change) => (
                <div
                  key={change.case_id}
                  className="text-[11.5px] truncate"
                  style={{ color: 'var(--brand-secondary-text)' }}
                >
                  <span style={{ color: 'inherit' }}>{change.business_name || change.case_id}</span>
                  {change.decision_to && (
                    <>
                      {' · '}
                      {DECISION_LABEL[change.decision_to] ?? change.decision_to}
                    </>
                  )}
                  {change.grade_to && <> · grade {change.grade_to}</>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      {/* The one claim worth repeating: thresholds move, arithmetic does not. */}
      {affected && affected.formulas.length > 0 && (
        <p
          className="md:col-span-3 text-[11.5px] pt-2 border-t"
          style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-secondary-text)' }}
        >
          Formulas keep their definitions. Recorded decisions and appraised cases are never altered.
        </p>
      )}
    </div>
  );
}

/** The settings themselves, as a one-line summary for the footer. */
export function ChangeSummary({ affected }: { affected: Affected | null }) {
  const moved = affected?.changed_knobs ?? [];
  if (moved.length === 0) return null;
  return (
    <span className="text-[12px] truncate" style={{ color: 'var(--brand-secondary-text)' }}>
      {moved
        .slice(0, 2)
        .map((k) => `${k.label} ${formatValue(k.unit, k.from)}\u2192${formatValue(k.unit, k.to)}`)
        .join(', ')}
      {moved.length > 2 ? ` and ${moved.length - 2} more` : ''}
    </span>
  );
}

function Heading({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] font-semibold mb-1.5" style={{ color: 'var(--brand-secondary-text)' }}>
      {children}
    </div>
  );
}
