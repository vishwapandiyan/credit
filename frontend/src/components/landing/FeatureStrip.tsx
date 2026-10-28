import { FileCheck, Calculator, Workflow, UserRoundCheck } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

interface Benefit {
  title: string;
  copy: string;
  icon: LucideIcon;
  tint: string;
}

const BENEFITS: Benefit[] = [
  {
    title: 'Every number has a source',
    copy: 'Each figure in the memo links back to the document, page and formula it came from.',
    icon: FileCheck,
    tint: 'var(--brand-deep-red)',
  },
  {
    title: 'The same inputs give the same answer',
    copy: 'Ratios and thresholds are deterministic arithmetic against a recorded policy version.',
    icon: Calculator,
    tint: 'var(--brand-sage-green)',
  },
  {
    title: 'Intake through to draft memo',
    copy: 'Documents, reconciliation, cash flow and policy checks arrive as one appraisal.',
    icon: Workflow,
    tint: 'var(--brand-deep-red)',
  },
  {
    title: 'The officer decides',
    copy: 'The desk prepares and explains. No case is approved without a person recording it.',
    icon: UserRoundCheck,
    tint: 'var(--brand-sage-green)',
  },
];

/**
 * The four claims that matter, as a ruled band rather than four identical
 * bordered cards. Separators carry the division, which keeps the warm field
 * open and stops this reading as another row in a card kit.
 */
export function FeatureStrip() {
  return (
    <section id="benefits" className="max-w-[1320px] mx-auto px-6 py-20 md:py-28">
      <div className="max-w-2xl mb-14">
        <h2
          className="font-semibold leading-[1.1] mb-4"
          style={{ fontSize: 'clamp(1.75rem, 3vw, 2.6rem)', color: '#000' }}
        >
          Built so a credit decision can be defended
        </h2>
        <p className="text-lg leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
          Not to decide faster than the officer. To put the evidence, the arithmetic and the
          unresolved questions in front of them in one place.
        </p>
      </div>

      <ul className="grid sm:grid-cols-2 lg:grid-cols-4 gap-x-10 gap-y-12">
        {BENEFITS.map((benefit, index) => {
          const Icon = benefit.icon;
          return (
            <li
              key={benefit.title}
              className={`group ${
                // Hairline separators instead of boxes. Suppressed on the
                // first item of each row so no rule hangs off the left edge.
                index % 2 === 0 ? 'sm:border-l-0' : 'sm:border-l'
              } lg:border-l ${index === 0 ? 'lg:border-l-0' : ''} sm:pl-10 lg:pl-10 first:pl-0 sm:first:pl-0`}
              style={{ borderColor: 'var(--brand-border)' }}
            >
              <span
                className="grid place-items-center w-11 h-11 rounded-xl mb-5 transition-transform duration-300 group-hover:-translate-y-0.5"
                style={{ background: benefit.tint }}
              >
                <Icon className="w-5 h-5" style={{ color: 'var(--brand-warm-white)' }} />
              </span>
              <h3 className="font-semibold text-base leading-snug mb-2" style={{ color: '#000' }}>
                {benefit.title}
              </h3>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
                {benefit.copy}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
