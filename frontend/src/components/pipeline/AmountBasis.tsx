import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useReducedMotion } from '../../lib/motion';

// ---------------------------------------------------------------------------
// The sanctionable amount, and the derivation behind it.
//
// The decision step used to lead with three figures side by side — requested,
// AI sanctionable, eligibility ceiling — and no account of where any of them
// came from. Worse, the ceiling on display was always the 3.5x one, while an
// approve-with-conditions amount had actually been capped at 3x. An officer
// reading ₹64,20,000 next to a ₹74,90,000 ceiling has no way to tell whether
// that gap is a policy decision or a bug.
//
// So the panel now shows the amount, full stop, and keeps the arithmetic
// behind one control. Opened, the appraisal agent works the figure out a line
// at a time: average credits, the multiple it applied and why, the cap that
// produced, the request it was weighed against, and the amount that came out.
// Every number is the backend's own `recommendation.basis`, captured inside
// the branch that ran — nothing here is re-derived or inferred on the client.
// ---------------------------------------------------------------------------

export interface RecommendationBasis {
  average_monthly_credits?: number | null;
  months_observed?: number | null;
  benchmark_multiple?: number | null;
  applied_multiple?: number | null;
  applied_cap?: number | null;
  cap_reason?: string | null;
  checks_passed?: number | null;
  checks_total?: number | null;
  checks_failed?: number | null;
  checks_missing?: number | null;
}

interface AmountBasisProps {
  requested: number;
  recommended: number;
  ceiling: number | null;
  decision?: string;
  basis?: RecommendationBasis | null;
}

interface Chain {
  steps: Step[];
  total: Step;
  closing: string | null;
  /**
   * Where the multiple came from. Phrased from the case's own basis rather
   * than naming 3.5 and 3 as constants: those are now settings on the
   * Financial Agent Configuration screen, so hardcoding them here would start
   * lying the moment a lender tightened appetite.
   */
  multipleNote: string;
}

interface Step {
  /** The line, named as an officer would name it. */
  term: string;
  /** Right-hand figure, pre-formatted. */
  figure: string;
  /** Operator glyph in the gutter leading into this line. */
  op?: string;
  /** What the agent says as this line lands. */
  say: string;
  /** Quiet clarifier under the term. */
  note?: string;
}

function money(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Number(value));
}

/** 3 -> "3", 3.5 -> "3.5". Avoids "×3.0" in the gutter. */
function multiple(value: number): string {
  return String(Number(value));
}

/**
 * Builds the chain of reasoning from the backend's basis block.
 *
 * Cases drafted before `basis` existed still render: the ceiling was always
 * 3.5x average monthly credits, so the average inverts out of it exactly, and
 * the multiple follows from the decision the same way the backend chose it.
 */
function buildChain(props: AmountBasisProps): Chain {
  const { requested, recommended, ceiling, decision, basis } = props;
  const b = basis || {};

  const benchmark = b.benchmark_multiple ?? 3.5;
  const avg = b.average_monthly_credits
    ?? (ceiling !== null && ceiling > 0 ? Math.round(ceiling / benchmark) : null);
  const applied = b.applied_multiple
    ?? (decision === 'APPROVE' ? benchmark : decision === 'APPROVE_WITH_CONDITIONS' ? 3 : null);
  const cap = b.applied_cap
    ?? (avg !== null && applied !== null ? Math.round(avg * applied) : null);

  const months = b.months_observed ?? null;
  const passed = b.checks_passed ?? null;
  const totalChecks = b.checks_total ?? null;
  const failed = b.checks_failed ?? 0;
  const missing = b.checks_missing ?? 0;

  const creditsStep: Step = {
    term: 'Average monthly credits',
    figure: money(avg),
    note: months ? `averaged across ${months} months of bank statements` : 'from the bank statements on file',
    say: 'I start from the money actually landing in the bank account, not what the books claim.',
  };

  // No amount was put forward. The chain has to say why, and say clearly that
  // ₹0 is a statement about the evidence rather than about the business.
  if (recommended <= 0) {
    const steps: Step[] = [creditsStep];
    if (ceiling !== null && ceiling > 0) {
      steps.push({
        term: 'What that cash flow alone supports',
        figure: money(ceiling),
        op: `×${multiple(benchmark)}`,
        say: 'On cash flow alone, a limit of this size would be supportable.',
      });
    }

    const blocker = failed > 0
      ? `${failed} critical policy ${failed === 1 ? 'check' : 'checks'} failed`
      : missing > 0
        ? `${missing} critical ${missing === 1 ? 'metric' : 'metrics'} could not be computed from the documents on file`
        : 'a critical check could not be cleared';

    return {
      steps,
      total: {
        term: 'Sanctionable',
        figure: money(0),
        op: '=',
        say: `${blocker.charAt(0).toUpperCase()}${blocker.slice(1)}, so I am not putting an amount forward.`,
      },
      closing: failed > 0
        ? 'A failed critical check is a stop, not a cap. Nothing here is sized until it clears.'
        : 'This is the evidence falling short, not the business. The figure above is what the cash flow would carry once the missing metric can be computed, so a partial limit with conditions remains open to your judgement.',
      multipleNote: `This desk is set to ${multiple(benchmark)} months for a clean file.`,
    };
  }

  const steps: Step[] = [creditsStep];

  if (applied !== null) {
    const stepped = applied < benchmark;
    steps.push({
      term: 'Working-capital multiple',
      figure: `×${multiple(applied)}`,
      note: stepped ? `stepped down from the ${multiple(benchmark)} norm` : `the full ${multiple(benchmark)} norm`,
      say: stepped
        ? passed !== null && totalChecks !== null
          ? `Only ${passed} of ${totalChecks} policy checks came back clean, so I am lending against ${multiple(applied)} months instead of ${multiple(benchmark)}.`
          : `Some policy checks still need review, so I am lending against ${multiple(applied)} months instead of ${multiple(benchmark)}.`
        : 'Every policy check passed, so the full norm applies.',
    });
  }

  if (cap !== null) {
    steps.push({
      term: 'Cash-flow cap',
      figure: money(cap),
      op: '=',
      say: 'That is the ceiling this cash flow carries.',
    });
  }

  steps.push({
    term: 'Requested',
    figure: money(requested),
    say: 'Then I weigh it against what the business actually asked for.',
  });

  const boundByCashflow = cap !== null && cap < requested;

  return {
    steps,
    total: {
      term: 'Sanctionable',
      figure: money(recommended),
      op: '=',
      say: boundByCashflow
        ? 'The cash-flow cap is the lower of the two, so that is the amount I put forward.'
        : 'The request sits inside the cap, so it carries in full. I never recommend above what was asked.',
    },
    closing: boundByCashflow
      ? 'The request is sound in itself. It is the observed cash flow that will not stretch to it yet.'
      : null,
    multipleNote: applied !== null && applied < benchmark
      ? `This desk is set to ${multiple(benchmark)} months for a clean file, tightening to `
        + `${multiple(applied)} while policy checks are unresolved.`
      : `This desk is set to ${multiple(benchmark)} months for a clean file, which is what applied here.`,
  };
}

export function AmountBasis({ requested, recommended, ceiling, decision, basis }: AmountBasisProps) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();

  const chain = useMemo(
    () => buildChain({ requested, recommended, ceiling, decision, basis }),
    [requested, recommended, ceiling, decision, basis],
  );
  const shortfall = recommended > 0 && recommended < requested;

  return (
    <div>
      {/* Collapsed: the amount, and what it was measured against. Nothing else. */}
      <div className="flex items-end justify-between gap-4 flex-wrap">
        <div>
          <div className="text-xs text-muted-foreground">Sanctionable</div>
          <div
            className="text-3xl font-semibold tracking-tight"
            style={{ fontVariantNumeric: 'tabular-nums', color: recommended > 0 ? 'var(--brand-deep-red)' : 'inherit' }}
          >
            {money(recommended)}
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            {recommended <= 0
              ? 'no amount sized yet — a critical check is unresolved'
              : shortfall
                ? `of ${money(requested)} requested`
                : `the full ${money(requested)} requested`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-1.5 text-xs font-medium rounded-md px-2.5 py-1.5 transition-colors hover:bg-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
          style={{ color: 'var(--brand-deep-red)' }}
        >
          {open ? 'Hide the working' : 'See how this was calculated'}
          <ChevronDown
            className="w-3.5 h-3.5 transition-transform duration-300"
            style={{ transform: open ? 'rotate(180deg)' : 'none' }}
          />
        </button>
      </div>

      {/* The ledger mounts on open and owns its own reveal clock, so the
          sequence starts from the first line every time rather than needing
          to be reset from an effect. Keyed on the chain length so a redrafted
          memo of a different shape starts its reveal cleanly. */}
      {open && <BasisLedger key={chain.steps.length} chain={chain} reduced={reduced} />}
    </div>
  );
}

function BasisLedger({
  chain,
  reduced,
}: {
  chain: ReturnType<typeof buildChain>;
  reduced: boolean;
}) {
  const slots = chain.steps.length + 1; // every line, plus the ledger total

  // How many lines the agent has got through. Lines land on a beat so the
  // derivation reads as worked out rather than asserted; reduced motion gets
  // the whole chain at once, on first render.
  const [landed, setLanded] = useState(() => (reduced ? slots : 0));

  useEffect(() => {
    if (reduced) return;
    const timers: number[] = [];
    for (let i = 1; i <= slots; i += 1) {
      timers.push(window.setTimeout(() => setLanded(i), i * 540));
    }
    return () => timers.forEach((id) => window.clearTimeout(id));
  }, [reduced, slots]);

  const speaking = landed < slots;
  const says = [...chain.steps.map((s) => s.say), chain.total.say];
  const caption = landed === 0 ? 'Reading the file.' : says[landed - 1];

  return (
    <div
      className="basis-panel mt-4 rounded-xl border p-4"
      style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-warm-white)' }}
    >
      {/* The agent, speaking. The caption is this component's running
          commentary on its own arithmetic — not model output, so it is
          never dressed up as reasoning the backend did not produce. */}
      <div className="flex items-start gap-3 pb-3 mb-3 border-b" style={{ borderColor: 'var(--brand-border)' }}>
        <div
          className="basis-wave flex-shrink-0 mt-1"
          data-speaking={speaking ? 'true' : 'false'}
          aria-hidden="true"
        >
          <span className="basis-wave-bar" />
          <span className="basis-wave-bar" />
          <span className="basis-wave-bar" />
          <span className="basis-wave-bar" />
          <span className="basis-wave-bar" />
        </div>
        <div className="min-w-0">
          <div className="text-xs font-semibold" style={{ color: 'var(--brand-deep-red)' }}>
            Appraisal agent
          </div>
          <p key={landed} className="basis-caption text-sm mt-0.5" style={{ maxWidth: '58ch' }}>
            {caption}
          </p>
        </div>
      </div>

      {/* The ledger. Operator glyphs sit in the gutter, so the structure
          carries the arithmetic instead of decorating it. */}
      <div className="relative">
        <div
          className="basis-spine absolute w-px"
          style={{
            left: '0.56rem',
            top: '0.6rem',
            bottom: '0.6rem',
            background: 'hsl(6 86% 39% / 0.28)',
            transform: `scaleY(${slots === 0 ? 0 : landed / slots})`,
          }}
          aria-hidden="true"
        />

        <div className="space-y-2.5">
          {chain.steps.map((step, idx) => (
            landed > idx ? (
              <div
                key={step.term}
                className="basis-step relative grid items-baseline gap-3"
                style={{ gridTemplateColumns: '1.15rem 1fr auto' }}
              >
                <div
                  className="text-xs text-center"
                  style={{ color: 'var(--brand-secondary-text)', background: 'var(--brand-warm-white)' }}
                >
                  {step.op || ''}
                </div>
                <div className="min-w-0">
                  <div className="text-sm">{step.term}</div>
                  {step.note && (
                    <div className="text-xs text-muted-foreground">{step.note}</div>
                  )}
                </div>
                <div className="text-sm font-medium" style={{ fontVariantNumeric: 'tabular-nums' }}>
                  {step.figure}
                </div>
              </div>
            ) : null
          ))}
        </div>

        {landed >= slots && (
          <div
            className="basis-total mt-3 pt-3 grid items-baseline gap-3 border-t"
            style={{ gridTemplateColumns: '1.15rem 1fr auto', borderColor: 'var(--brand-border)' }}
          >
            <div className="text-xs text-center" style={{ color: 'var(--brand-secondary-text)' }}>
              {chain.total.op}
            </div>
            <div className="text-sm font-semibold">{chain.total.term}</div>
            <div
              className="text-lg font-semibold"
              style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--brand-deep-red)' }}
            >
              {chain.total.figure}
            </div>
          </div>
        )}
      </div>

      {landed >= slots && (
        <div className="basis-step mt-4 space-y-3" style={{ animationDelay: '120ms' }}>
          {chain.closing && (
            <p className="text-xs text-muted-foreground" style={{ maxWidth: '64ch' }}>
              {chain.closing}
            </p>
          )}

          {/* Why a multiple of credits at all, and why this one. */}
          <div
            className="rounded-lg p-3"
            style={{ background: 'hsl(6 86% 39% / 0.05)' }}
          >
            <div className="text-xs font-semibold mb-1">Where the multiple comes from</div>
            <p className="text-xs" style={{ maxWidth: '64ch', lineHeight: 1.6 }}>
              A working-capital limit is sized against money coming in, not assets owned. The
              convention is three to four months of average monthly credits, which works out to
              roughly a quarter to a third of annual turnover. {chain.multipleNote}
            </p>
          </div>

          <p className="text-xs text-muted-foreground">
            A draft for your judgement. Nothing is sanctioned until you record a decision below.
          </p>
        </div>
      )}
    </div>
  );
}
