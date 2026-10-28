import { useFigureTransition, useReducedMotion } from '../../lib/motion';

// ---------------------------------------------------------------------------
// A numeric figure.
//
// Two jobs, both of which matter on a credit desk:
//
//  1. Tabular numerals. Every digit occupies the same advance width, so
//     figures in a column align on their decimal point and a changing number
//     does not shift the layout around it. This is the defining typographic
//     property of a ledger and proportional digits are the usual giveaway
//     that a "financial" UI was never set by someone reading the numbers.
//
//  2. Change is shown, arrival is not. The value eases only when an
//     already-visible number genuinely changes — never on mount. Animating
//     every figure on page load is decoration and delays reading; animating a
//     figure the moment it moves tells the officer something happened.
// ---------------------------------------------------------------------------

interface FigureProps {
  value: number;
  /** Renders the eased number. Receives an interpolated value mid-transition. */
  format?: (value: number) => string;
  /** Opt out of the transition for figures that are not worth drawing to. */
  animate?: boolean;
  className?: string;
}

export function Figure({ value, format, animate = true, className = '' }: FigureProps) {
  const reducedMotion = useReducedMotion();
  const display = useFigureTransition(value, animate && !reducedMotion);
  const formatter = format ?? ((n: number) => String(Math.round(n)));

  return (
    <span className={`tabular-nums ${className}`} aria-live="off">
      {formatter(display)}
    </span>
  );
}

/** Integer counter. Rounds the interpolated value while rolling. */
export function CountFigure({ value, className = '' }: { value: number; className?: string }) {
  return <Figure value={value} format={(n) => String(Math.round(n))} className={className} />;
}
