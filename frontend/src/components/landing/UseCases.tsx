import { useState } from 'react';
import { ArrowRight } from 'lucide-react';

interface UseCase {
  id: string;
  label: string;
  question: string;
  body: string;
  /** What the desk produces, phrased as the officer would read it. */
  output: string[];
}

const USE_CASES: UseCase[] = [
  {
    id: 'working-capital',
    label: 'Working capital review',
    question: 'Do the three sets of books agree with each other?',
    body:
      'Bank statements, GST returns and ITR filings are reconciled against one another before a single ratio is computed. Where they disagree, the disagreement is the finding, not an averaged number that hides it.',
    output: [
      'Turnover as filed, as returned, and as banked, side by side',
      'Every month of statement coverage the period expects',
      'Ratios computed only once the inputs behind them are verified',
    ],
  },
  {
    id: 'discrepancy',
    label: 'Discrepancy investigation',
    question: 'Where did the missing turnover go?',
    body:
      'A gap between reported turnover and bank credits is investigated and explained, with a stated hypothesis and a named unresolved amount. It is never silently closed, and it never becomes an average of two numbers that disagree.',
    output: [
      'The size of the gap, in rupees, not a percentage',
      'A hypothesis with the evidence that supports it',
      'What remains unexplained, stated plainly',
    ],
  },
  {
    id: 'repayment',
    label: 'Repayment capacity',
    question: 'Can this business actually service the EMI?',
    body:
      'Debt service and EMI scenarios are built from the same ledger the officer has already reviewed, with every input visible. They are labelled as scenarios against observed credits, not forecasts.',
    output: [
      'Debt service coverage with each input traceable',
      'EMI against observed bank credits, month by month',
      'Withheld rather than guessed when coverage is short',
    ],
  },
];

/**
 * Scenario selector. These were three static cards sitting in a row, which
 * gave a reader no reason to engage and no room for the detail that makes
 * each scenario convincing. Choosing one now swaps the panel, so the depth
 * is available without the section having to be three times as tall.
 */
export function UseCases() {
  const [activeId, setActiveId] = useState(USE_CASES[0].id);
  const active = USE_CASES.find((u) => u.id === activeId) ?? USE_CASES[0];

  return (
    <section id="use-cases" className="max-w-[1320px] mx-auto px-6 pb-20 md:pb-28">
      <div className="max-w-2xl mb-12">
        <h2
          className="font-semibold leading-[1.1] mb-4"
          style={{ fontSize: 'clamp(1.75rem, 3vw, 2.6rem)', color: '#000' }}
        >
          What it does on a real file
        </h2>
        <p className="text-lg leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
          Three questions that take an officer an afternoon each.
        </p>
      </div>

      <div className="grid lg:grid-cols-[minmax(0,320px)_1fr] gap-8 lg:gap-12 items-start">
        {/* Selector */}
        <div role="tablist" aria-label="Scenarios" className="flex flex-col gap-2">
          {USE_CASES.map((useCase) => {
            const isActive = useCase.id === active.id;
            return (
              <button
                key={useCase.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-controls={`panel-${useCase.id}`}
                onClick={() => setActiveId(useCase.id)}
                className="group text-left rounded-xl px-5 py-4 border transition-all duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  background: isActive ? 'var(--brand-card-white)' : 'transparent',
                  borderColor: isActive ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                  boxShadow: isActive ? '0 14px 34px -18px hsl(12 40% 20% / 0.26)' : 'none',
                  outlineColor: 'var(--brand-deep-red)',
                }}
              >
                <span className="flex items-center justify-between gap-3">
                  <span
                    className="font-semibold text-sm"
                    style={{ color: isActive ? 'var(--brand-deep-red)' : '#000' }}
                  >
                    {useCase.label}
                  </span>
                  <ArrowRight
                    className={`w-4 h-4 flex-shrink-0 transition-all duration-300 ${
                      isActive ? 'opacity-100' : 'opacity-0 -translate-x-1 group-hover:opacity-50 group-hover:translate-x-0'
                    }`}
                    style={{ color: 'var(--brand-deep-red)' }}
                  />
                </span>
                <span
                  className="block text-xs mt-1 leading-snug"
                  style={{ color: 'var(--brand-secondary-text)' }}
                >
                  {useCase.question}
                </span>
              </button>
            );
          })}
        </div>

        {/* Panel */}
        <div
          id={`panel-${active.id}`}
          role="tabpanel"
          aria-labelledby={active.id}
          // Keying on the active id remounts the panel, so the content
          // transition runs on each change rather than only the first.
          key={active.id}
          className="rounded-2xl border p-7 md:p-9 animate-fade-in"
          style={{ background: 'var(--brand-card-white)', borderColor: 'var(--brand-border)' }}
        >
          <h3 className="font-semibold text-xl leading-snug mb-4" style={{ color: '#000' }}>
            {active.question}
          </h3>
          <p className="text-base leading-relaxed mb-7" style={{ color: 'var(--brand-secondary-text)' }}>
            {active.body}
          </p>

          <div
            className="pt-6 border-t"
            style={{ borderColor: 'var(--brand-border)' }}
          >
            <h4 className="text-sm font-semibold mb-3.5" style={{ color: '#000' }}>
              What the officer gets
            </h4>
            <ul className="space-y-2.5">
              {active.output.map((line) => (
                <li key={line} className="flex items-start gap-3">
                  <span
                    className="mt-[7px] w-1.5 h-1.5 rounded-full flex-shrink-0"
                    style={{ background: 'var(--brand-sage-green)' }}
                  />
                  <span className="text-sm leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
                    {line}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
