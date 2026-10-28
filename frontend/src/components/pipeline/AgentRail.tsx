import { useEffect, useRef, useState } from 'react';
import {
  FolderOpen,
  FileSearch,
  Calculator,
  GitCompareArrows,
  Wallet,
  ShieldCheck,
  FileSignature,
  Gavel,
  Check,
  Lock,
  AlertTriangle,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

// ---------------------------------------------------------------------------
// The agent rail.
//
// A progress dial at the top, then one node per step on a single spine. Four
// states an officer can read at a glance: waiting, working, done, stopped.
//
// Written for a credit officer, not for whoever built the pipeline — no stage
// counts, no agent taxonomy, no notes about which steps share a worker. Each
// node says what is happening to the application in the words the officer
// would use, and once a step is done it says what came out of it.
//
// A node opens only once it has something to show. The decision step is the
// deliberate exception: it sits at `waiting` until a person records something,
// so gating purely on completion left the one step the officer must act on
// permanently locked.
// ---------------------------------------------------------------------------

interface StepCopy {
  icon: LucideIcon;
  title: string;
  working: string;
  waiting: string;
}

const STEP_COPY: Record<string, StepCopy> = {
  intake: {
    icon: FolderOpen,
    title: 'Application',
    working: 'Opening the application',
    waiting: 'Application details',
  },
  document_intelligence: {
    icon: FileSearch,
    title: 'Documents',
    working: 'Reading the documents',
    waiting: 'Waiting for documents',
  },
  financial_analysis: {
    icon: Calculator,
    title: 'Financial position',
    working: 'Working out the figures',
    waiting: 'Needs the documents first',
  },
  reconciliation: {
    icon: GitCompareArrows,
    title: 'Cross-checks',
    working: 'Comparing the books',
    waiting: 'Needs the documents first',
  },
  cashflow_repayment: {
    icon: Wallet,
    title: 'Repayment ability',
    working: 'Checking they can repay',
    waiting: 'Needs the documents first',
  },
  credit_policy: {
    icon: ShieldCheck,
    title: 'Policy checks',
    working: 'Running the policy checks',
    waiting: 'Needs the figures first',
  },
  appraisal: {
    icon: FileSignature,
    title: 'Credit memo',
    working: 'Writing up the memo',
    waiting: 'Written once the checks pass',
  },
  officer_decision: {
    icon: Gavel,
    title: 'Your decision',
    working: 'Waiting for you',
    waiting: 'Yours to record',
  },
};

/**
 * Turns the backend's own detail strings into something an officer reads.
 * Falls through to the original text when there is no confident mapping, so
 * nothing is hidden just because it wasn't anticipated.
 */
function plainResult(stageName: string, detail?: string): string {
  const raw = (detail || '').trim();
  if (!raw) return '';

  const documents = raw.match(/^(\d+)\s+documents?\s+extracted$/i);
  if (documents) {
    const n = Number(documents[1]);
    return `${n} document${n === 1 ? '' : 's'} read`;
  }

  const metrics = raw.match(/^(\d+)\s+metrics?$/i);
  if (metrics) {
    const n = Number(metrics[1]);
    return `${n} figure${n === 1 ? '' : 's'} calculated`;
  }

  const cam = raw.match(/^Draft CAM v(\d+)$/i);
  if (cam) return `Draft memo ready (v${cam[1]})`;

  const reconciliation: Record<string, string> = {
    unresolved: 'Gap still unexplained',
    explained_with_evidence: 'Gap explained with evidence',
    partially_explained: 'Gap partly explained',
    no_material_gap: 'No material gap',
  };
  if (reconciliation[raw.toLowerCase()]) return reconciliation[raw.toLowerCase()];

  if (stageName === 'credit_policy' && /^[a-z_]+_v\d+$/i.test(raw)) {
    return 'Checked against the lending policy';
  }

  if (/^DSCR and repayment scenarios are ready$/i.test(raw)) {
    return 'Repayment scenarios ready';
  }

  const decisions: Record<string, string> = {
    approve: 'Approved by you',
    reject: 'Rejected by you',
    further_review: 'Referred for further review',
  };
  if (decisions[raw.toLowerCase()]) return decisions[raw.toLowerCase()];

  return raw;
}

export interface RailStage {
  name: string;
  label: string;
  status: string;
  detail?: string;
}

interface AgentRailProps {
  stages: RailStage[];
  selectedName: string | null;
  onSelect: (stage: RailStage) => void;
  followedName?: string | null;
}

const DIAL_RADIUS = 30;
const DIAL_CIRCUMFERENCE = 2 * Math.PI * DIAL_RADIUS;

export function AgentRail({ stages, selectedName, onSelect, followedName }: AgentRailProps) {
  // Track which steps have only just finished, so the tick animates once at
  // the moment it happens rather than on every re-render.
  const seenComplete = useRef<Set<string>>(new Set());
  const [justDone, setJustDone] = useState<Set<string>>(new Set());

  useEffect(() => {
    const nowComplete = stages.filter((s) => s.status === 'complete').map((s) => s.name);
    const fresh = nowComplete.filter((n) => !seenComplete.current.has(n));
    if (fresh.length === 0) return;

    fresh.forEach((n) => seenComplete.current.add(n));
    setJustDone(new Set(fresh));
    const timer = setTimeout(() => setJustDone(new Set()), 700);
    return () => clearTimeout(timer);
  }, [stages]);

  const doneCount = stages.filter((s) => s.status === 'complete').length;
  const working = stages.filter((s) => s.status === 'in_progress');
  const stopped = stages.filter((s) => s.status === 'blocked');
  const progress = stages.length > 0 ? doneCount / stages.length : 0;

  const headline =
    working.length > 0
      ? working.map((s) => STEP_COPY[s.name]?.title || s.label).join(', ')
      : stopped.length > 0
        ? `Stopped at ${STEP_COPY[stopped[0].name]?.title || stopped[0].label}`
        : doneCount === stages.length && stages.length > 0
          ? 'All steps finished'
          : 'Waiting to start';

  const subline =
    working.length > 0
      ? STEP_COPY[working[0].name]?.working || 'Working'
      : stopped.length > 0
        ? plainResult(stopped[0].name, stopped[0].detail) || 'Needs attention'
        : doneCount === stages.length && stages.length > 0
          ? 'Ready for your decision'
          : 'Upload documents to begin';

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Dial. A real arc of real progress, giving the column a visual anchor
          instead of opening on another row of text. */}
      <div className="flex items-center gap-4 mb-5 flex-shrink-0">
        <div className="relative flex-shrink-0" style={{ width: 72, height: 72 }}>
          <svg width="72" height="72" viewBox="0 0 72 72" className="-rotate-90">
            <circle
              cx="36"
              cy="36"
              r={DIAL_RADIUS}
              fill="none"
              strokeWidth="6"
              stroke="var(--brand-border)"
            />
            <circle
              cx="36"
              cy="36"
              r={DIAL_RADIUS}
              fill="none"
              strokeWidth="6"
              strokeLinecap="round"
              stroke={stopped.length > 0 ? 'var(--brand-deep-red)' : 'var(--brand-sage-green)'}
              strokeDasharray={DIAL_CIRCUMFERENCE}
              strokeDashoffset={DIAL_CIRCUMFERENCE * (1 - progress)}
              style={{ transition: 'stroke-dashoffset 600ms cubic-bezier(0.22, 1, 0.36, 1)' }}
            />
          </svg>
          <span className="absolute inset-0 grid place-items-center">
            <span className="text-center leading-none">
              <span className="block text-base font-semibold tabular-nums" style={{ color: '#000' }}>
                {doneCount}
                <span className="text-xs font-normal" style={{ color: 'var(--brand-secondary-text)' }}>
                  /{stages.length}
                </span>
              </span>
              <span className="block text-[9px] mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
                steps
              </span>
            </span>
          </span>
          {/* Pulsing ring outside the dial while something is genuinely
              running. Drawn as a border rather than a fill so it never tints
              the figure in the middle. */}
          {working.length > 0 && (
            <span
              className="absolute -inset-1 rounded-full rail-breathe pointer-events-none"
              style={{ border: '2px solid var(--brand-deep-red)' }}
              aria-hidden="true"
            />
          )}
        </div>

        <div className="min-w-0">
          <h2
            className="flex items-center gap-2 font-semibold text-sm leading-tight"
            style={{ color: '#000' }}
            aria-live="polite"
          >
            <span className="truncate">{headline}</span>
            {working.length > 0 && (
              <span className="flex items-center gap-1 flex-shrink-0" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span
                    key={i}
                    className="thinking-dot w-1 h-1 rounded-full"
                    style={{ background: 'var(--brand-deep-red)' }}
                  />
                ))}
              </span>
            )}
          </h2>
          <p className="text-xs leading-snug mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
            {subline}
          </p>
        </div>
      </div>

      <ol className="relative flex-1 min-h-0 overflow-y-auto pr-1">
        {stages.map((stage, index) => {
          const copy = STEP_COPY[stage.name];
          const Icon = copy?.icon || FolderOpen;
          const isWorking = stage.status === 'in_progress';
          const isDone = stage.status === 'complete';
          const isBlocked = stage.status === 'blocked';
          const isSelected = selectedName === stage.name;
          const popped = justDone.has(stage.name);
          const followed = followedName === stage.name;

          const isDecisionStep = stage.name === 'officer_decision';
          const analysisReady = stages.some(
            (s) => s.name === 'appraisal' && (s.status === 'complete' || s.status === 'blocked'),
          );
          const openable = isDone || isBlocked || (isDecisionStep && analysisReady);
          // Open, not finished, waiting on a person: the officer's turn.
          const isActionable = openable && !isDone && !isBlocked;

          const isLast = index === stages.length - 1;
          const nextWorking = stages[index + 1]?.status === 'in_progress';
          const spineLive = isDone && nextWorking;
          const spineDone = isDone && !nextWorking;

          const body = (
            <div
              className={`relative flex items-start gap-3 py-2 pl-3 pr-2 rounded-r-lg transition-colors ${
                followed ? 'follow-glow' : ''
              }`}
              style={{
                // A left accent bar rather than a filled rectangle, so the rail
                // reads as a track with markers on it instead of a stack of
                // boxes.
                borderLeft: `2px solid ${
                  isSelected
                    ? 'var(--brand-deep-red)'
                    : isWorking || isActionable
                      ? 'hsl(6 86% 39% / 0.35)'
                      : 'transparent'
                }`,
                background: isSelected ? 'hsl(6 86% 39% / 0.045)' : 'transparent',
              }}
            >
              <span
                className={`relative grid place-items-center w-10 h-10 rounded-full flex-shrink-0 ${
                  popped ? 'tick-ring' : ''
                }`}
                style={{
                  background: isDone
                    ? 'hsl(78 35% 40% / 0.14)'
                    : isWorking
                      ? 'var(--brand-deep-red)'
                      : isBlocked
                        ? 'hsl(6 86% 39% / 0.12)'
                        : isActionable
                          ? 'hsl(6 86% 39% / 0.1)'
                          : 'var(--brand-warm-white)',
                  border: isDone
                    ? '1px solid hsl(78 35% 40% / 0.45)'
                    : isWorking || isBlocked || isActionable
                      ? '1px solid var(--brand-deep-red)'
                      : '1px dashed var(--brand-border)',
                }}
              >
                {isWorking && <span className="rail-scan" aria-hidden="true" />}

                {isDone ? (
                  <Check
                    className={`w-4 h-4 ${popped ? 'tick-pop' : ''}`}
                    style={{ color: 'var(--brand-sage-green)' }}
                  />
                ) : isBlocked ? (
                  <AlertTriangle className="w-4 h-4" style={{ color: 'var(--brand-deep-red)' }} />
                ) : (
                  <Icon
                    className="w-4 h-4"
                    style={{
                      color: isWorking
                        ? 'var(--brand-warm-white)'
                        : isActionable
                          ? 'var(--brand-deep-red)'
                          : 'var(--brand-secondary-text)',
                    }}
                  />
                )}
              </span>

              <span className="min-w-0 flex-1 pt-1">
                <span className="flex items-center justify-between gap-2">
                  <span
                    className="font-semibold text-sm truncate"
                    style={{
                      color:
                        isDone || isWorking || isBlocked || isActionable
                          ? '#000'
                          : 'var(--brand-secondary-text)',
                    }}
                  >
                    {copy?.title || stage.label}
                  </span>
                  {!openable && !isWorking && (
                    <Lock
                      className="w-3 h-3 flex-shrink-0"
                      style={{ color: 'var(--brand-border)' }}
                      aria-hidden="true"
                    />
                  )}
                </span>

                <span
                  className="block text-xs leading-snug mt-0.5"
                  style={{
                    color:
                      isWorking || isBlocked || isActionable
                        ? 'var(--brand-deep-red)'
                        : 'var(--brand-secondary-text)',
                  }}
                >
                  {isWorking
                    ? copy?.working || 'Working'
                    : isDone
                      ? plainResult(stage.name, stage.detail) || 'Done'
                      : isBlocked
                        ? plainResult(stage.name, stage.detail) || 'Stopped'
                        : isActionable
                          ? 'Ready for you to record'
                          : copy?.waiting || ''}
                </span>
              </span>
            </div>
          );

          return (
            <li key={stage.name} className="relative">
              {openable ? (
                <button
                  type="button"
                  onClick={() => onSelect(stage)}
                  aria-current={isSelected ? 'step' : undefined}
                  className="w-full text-left rounded-r-lg hover:bg-black/[0.02] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                  style={{ outlineColor: 'var(--brand-deep-red)' }}
                >
                  {body}
                </button>
              ) : (
                <div
                  aria-disabled="true"
                  title={isWorking ? 'Still running' : 'Opens once this step has run'}
                  className="w-full cursor-not-allowed"
                >
                  {body}
                </div>
              )}

              {/* Spine segment to the next node */}
              {!isLast && (
                <span
                  aria-hidden="true"
                  className={`absolute left-[31px] w-[2px] rounded-full ${spineLive ? 'spine-live' : ''}`}
                  style={{
                    top: 48,
                    height: 'calc(100% - 44px)',
                    background: spineLive
                      ? undefined
                      : spineDone
                        ? 'hsl(78 35% 40% / 0.4)'
                        : 'var(--brand-border)',
                  }}
                />
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
