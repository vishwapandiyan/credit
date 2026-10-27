import { useEffect, useState } from 'react';
import {
  FileText,
  Calculator,
  ScanSearch,
  Wallet,
  ClipboardCheck,
  FileSignature,
  Gavel,
  ArrowRight,
  CircleCheck,
  Circle,
} from 'lucide-react';

const PIPELINE_STAGES = [
  {
    icon: FileText,
    name: 'Intake',
    copy: 'Business details, requested amount, tenure, and reporting period are recorded against a case file.',
  },
  {
    icon: ScanSearch,
    name: 'Documents',
    copy: 'Bank statements, GST returns, ITR, and financial statements are parsed. Unreadable fields are marked unreadable, not guessed.',
  },
  {
    icon: Calculator,
    name: 'Financials',
    copy: 'Around 60 standard ratios are computed from the extracted fields. A ratio with a missing input says exactly which field is missing — it does not show zero.',
  },
  {
    icon: ClipboardCheck,
    name: 'Reconciliation',
    copy: 'Reported turnover is checked against bank credits. Unexplained gaps are flagged as findings, not assumed to be fraud or assumed to be fine.',
  },
  {
    icon: Wallet,
    name: 'Cash flow',
    copy: 'DSCR and repayment scenarios are built from the same ledger data. If bank coverage is too thin to trust, DSCR is held back rather than estimated from a partial month.',
  },
  {
    icon: Gavel,
    name: 'Policy',
    copy: 'One versioned policy file is applied deterministically against the computed ratios. The policy engine does not sanction or reject — it reports pass, fail, or missing.',
  },
  {
    icon: FileSignature,
    name: 'Memo',
    copy: 'A credit appraisal memo is drafted with every figure traceable back to its source document and formula.',
  },
  {
    icon: CircleCheck,
    name: 'Decision',
    copy: 'The officer sees the requested amount, the system-computed eligibility ceiling, and the policy outcomes — then records approve, reject, or further review. Nothing is auto-approved.',
  },
];

const PREVIEW_STAGES = PIPELINE_STAGES.map((s) => s.name);

// A small, honest preview of the real case stepper — cycles through the
// actual 8 stages so the hero shows what the product does instead of a
// decorative abstract animation. Purely illustrative (demo timing, not a
// live case), but the stage list and sequence match AgenticUnderwriting.tsx.
function LivePipelinePreview() {
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const interval = setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % (PREVIEW_STAGES.length + 1));
    }, 1100);
    return () => clearInterval(interval);
  }, []);

  return (
    <div className="glass-card rounded-2xl border border-border/60 p-6 shadow-lg w-full max-w-sm">
      <div className="flex items-center justify-between mb-5">
        <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
          Case pipeline
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className="w-1.5 h-1.5 rounded-full bg-secondary animate-pulse-slow" />
          Sample case
        </span>
      </div>
      <div className="space-y-1">
        {PREVIEW_STAGES.map((name, idx) => {
          const isComplete = idx < activeIndex;
          const isActive = idx === activeIndex;
          return (
            <div
              key={name}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-lg transition-colors duration-500 ${
                isActive ? 'bg-primary/10' : ''
              }`}
            >
              <span className="relative flex-shrink-0 w-4 h-4">
                {isComplete ? (
                  <CircleCheck className="w-4 h-4 text-success animate-scale-in" />
                ) : isActive ? (
                  <span className="block w-4 h-4 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                ) : (
                  <Circle className="w-4 h-4 text-muted-foreground/40" />
                )}
              </span>
              <span
                className={`text-sm transition-colors duration-500 ${
                  isComplete
                    ? 'text-foreground'
                    : isActive
                      ? 'text-foreground font-medium'
                      : 'text-muted-foreground/60'
                }`}
              >
                {name}
              </span>
              {isActive && (
                <span className="ml-auto text-[10px] font-mono text-primary animate-pulse-slow">
                  running
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-5 pt-4 border-t border-border/60 text-xs text-muted-foreground leading-relaxed">
        Every real case runs this same sequence — this loop just replays it for demonstration.
      </div>
    </div>
  );
}

export default function MsmeLandingPage({ onEnter }: { onEnter: () => void }) {
  const [hoveredStage, setHoveredStage] = useState<number | null>(null);

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary-light/30 to-secondary-light/20">
      {/* Nav */}
      <nav className="border-b border-border bg-card/60 backdrop-blur-xl sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center">
              <Gavel className="w-4 h-4 text-primary-foreground" />
            </div>
            <span className="font-display font-semibold text-foreground">MSME Underwriting Desk</span>
          </div>
          <button
            onClick={onEnter}
            className="px-4 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            Sign in
          </button>
        </div>
      </nav>

      {/* Hero */}
      <section className="max-w-6xl mx-auto px-6 pt-16 pb-14 md:pt-24 md:pb-20">
        <div className="flex flex-col lg:flex-row items-center gap-12 lg:gap-8">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-secondary/10 border border-secondary/20 text-xs font-medium text-secondary mb-6">
              Working capital underwriting, for officers
            </div>
            <h1 className="font-display text-4xl md:text-5xl font-bold text-foreground leading-[1.15] mb-5">
              A credit file your officer can actually check, line by line.
            </h1>
            <p className="text-lg text-muted-foreground leading-relaxed mb-8">
              Upload a working capital application's documents and the desk runs the same eight
              steps a credit officer would: extract the numbers, compute the ratios, reconcile
              turnover against the bank, check DSCR, apply one policy file, draft the memo — and
              stop. The sanction decision is recorded by the officer, not the software.
            </p>
            <div className="flex flex-wrap items-center gap-4">
              <button
                onClick={onEnter}
                className="px-5 py-3 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors inline-flex items-center gap-2"
              >
                Open the desk
                <ArrowRight className="w-4 h-4" />
              </button>
              <span className="text-sm text-muted-foreground">
                No card, no signup form — this is an internal tool.
              </span>
            </div>
          </div>

          <div className="flex-shrink-0 w-full lg:w-auto flex justify-center lg:justify-end">
            <LivePipelinePreview />
          </div>
        </div>
      </section>

      {/* What it won't do */}
      <section className="max-w-6xl mx-auto px-6 pb-14">
        <div className="glass-card rounded-xl border border-border/60 p-6 md:p-8">
          <h2 className="font-display text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-4">
            Three things this is deliberately not
          </h2>
          <div className="grid md:grid-cols-3 gap-6">
            <div>
              <div className="text-base font-semibold text-foreground mb-1.5">Not an auto-approval engine</div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Policy checks report pass, fail, or missing. A missing DSCR is never treated as a passed one,
                and no case reaches "approved" without an officer recording that decision.
              </p>
            </div>
            <div>
              <div className="text-base font-semibold text-foreground mb-1.5">Not a black box</div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Every number in the memo links back to the document, page, and formula it came from.
                If a ratio can't be computed, the reason names the exact missing field.
              </p>
            </div>
            <div>
              <div className="text-base font-semibold text-foreground mb-1.5">Not a forecasting tool</div>
              <p className="text-sm text-muted-foreground leading-relaxed">
                Repayment scenarios are EMI arithmetic against observed bank credits — labelled as
                scenarios, because that's what they are. They are not predictions of future repayment.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Pipeline */}
      <section className="max-w-6xl mx-auto px-6 pb-20">
        <h2 className="font-display text-2xl font-bold text-foreground mb-2">The eight stages</h2>
        <p className="text-muted-foreground mb-8 max-w-2xl">
          This is the actual pipeline every case runs through — the same stage list and order
          shown on the case screen once an application is open.
        </p>
        <div className="grid md:grid-cols-2 gap-3">
          {PIPELINE_STAGES.map((stage, idx) => {
            const Icon = stage.icon;
            const isHovered = hoveredStage === idx;
            return (
              <div
                key={stage.name}
                onMouseEnter={() => setHoveredStage(idx)}
                onMouseLeave={() => setHoveredStage(null)}
                className={`flex gap-4 p-4 rounded-xl border transition-colors ${
                  isHovered ? 'border-primary/30 bg-primary/5' : 'border-border bg-card/40'
                }`}
              >
                <div className="flex-shrink-0 flex flex-col items-center">
                  <div className={`w-9 h-9 rounded-lg flex items-center justify-center text-xs font-semibold font-mono ${
                    isHovered ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground'
                  }`}>
                    {idx + 1}
                  </div>
                </div>
                <div>
                  <div className="flex items-center gap-2 mb-1">
                    <Icon className="w-4 h-4 text-primary" />
                    <span className="font-display font-semibold text-foreground">{stage.name}</span>
                  </div>
                  <p className="text-sm text-muted-foreground leading-relaxed">{stage.copy}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-border">
        <div className="max-w-6xl mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm text-muted-foreground">
          <span>MSME Underwriting Desk — working capital facility review</span>
          <button onClick={onEnter} className="text-primary font-medium hover:text-primary/80 transition-colors">
            Open the desk →
          </button>
        </div>
      </footer>
    </div>
  );
}
