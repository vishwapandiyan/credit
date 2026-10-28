import { AlertTriangle } from 'lucide-react';
import { type GradingLadder, type Knob } from './types';

// ---------------------------------------------------------------------------
// How the grade is set.
//
// Four tiles showing every score a case can actually land on, then the three
// thresholds that produce them.
//
// The unreachable-grade warning stays, cut to one line. With three rules a
// pass rate can only be 0, 1/3, 2/3 or 1, so a 70% grade B threshold makes B
// impossible — 2/3 is 66.7%. The previous browser-side grading had the same
// hole and never said so.
// ---------------------------------------------------------------------------

const BANDS: Array<[string, string]> = [
  ['A', 'grade_band_a'],
  ['B', 'grade_band_b'],
  ['C', 'grade_band_c'],
];

export function GradingPanel({
  grading,
  knobs,
  values,
  editable,
  errors,
  onChange,
}: {
  grading: GradingLadder;
  knobs: Knob[];
  values: Record<string, number>;
  editable: boolean;
  errors: Array<{ field: string | null; message: string }>;
  onChange: (key: string, value: number) => void;
}) {
  const knobByKey = new Map(knobs.map((k) => [k.key, k]));

  return (
    <div className="grid gap-x-8 gap-y-4 lg:grid-cols-2">
      {/* What a case can score */}
      <div>
        <div className="text-[12px] mb-2" style={{ color: 'var(--brand-secondary-text)' }}>
          {grading.rule_count} checks run per case. Every score a case can land on:
        </div>
        <div className="flex gap-2">
          {grading.outcomes.map((outcome) => (
            <div
              key={outcome.passed}
              className="flex-1 py-2 rounded-lg text-center border"
              style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
            >
              <div
                className="text-[22px] font-semibold leading-none"
                style={{ color: 'var(--brand-deep-red)' }}
              >
                {outcome.grade}
              </div>
              <div className="text-[11px] mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                {outcome.passed} of {outcome.of}
              </div>
            </div>
          ))}
        </div>

        {grading.unreachable_grades.length > 0 && (
          <div
            className="flex items-start gap-2 mt-2 p-2 rounded text-[11.5px]"
            style={{ background: 'hsl(50 80% 55% / 0.2)' }}
          >
            <AlertTriangle
              className="w-3.5 h-3.5 mt-0.5 flex-shrink-0"
              style={{ color: 'hsl(35 72% 30%)' }}
            />
            <span>
              Grade {grading.unreachable_grades.join(' and ')} can never occur with{' '}
              {grading.rule_count} checks. Lower the threshold or add a policy rule.
            </span>
          </div>
        )}
      </div>

      {/* The thresholds */}
      <div className="space-y-2.5">
        {BANDS.map(([grade, key]) => {
          const knob = knobByKey.get(key);
          if (!knob) return null;
          const error = errors.find((e) => e.field === key)?.message;
          const moved = Math.abs(values[key] - knob.default) > 1e-9;
          return (
            <div key={key}>
              <div className="flex items-center gap-3">
                <span className="text-[13px] w-24 flex-shrink-0">Grade {grade} from</span>

                <input
                  type="range"
                  className="policy-slider flex-1"
                  min={knob.minimum}
                  max={knob.maximum}
                  step={0.05}
                  value={values[key]}
                  disabled={!editable}
                  aria-label={`Grade ${grade} threshold`}
                  onChange={(e) => onChange(key, Number(e.target.value))}
                  style={{
                    background: `linear-gradient(to right,
                      var(--brand-deep-red) 0%,
                      var(--brand-deep-red) ${((values[key] - knob.minimum) / (knob.maximum - knob.minimum)) * 100}%,
                      var(--brand-border) ${((values[key] - knob.minimum) / (knob.maximum - knob.minimum)) * 100}%,
                      var(--brand-border) 100%)`,
                    backgroundSize: '100% 6px',
                    backgroundPosition: 'center',
                    backgroundRepeat: 'no-repeat',
                    borderRadius: '3px',
                  }}
                />

                <span
                  className="text-[15px] font-semibold w-11 text-right flex-shrink-0"
                  style={{
                    fontVariantNumeric: 'tabular-nums',
                    color: error ? 'var(--brand-deep-red)' : undefined,
                  }}
                >
                  {Math.round(values[key] * 100)}%
                </span>

                <span
                  className="text-[11px] w-16 flex-shrink-0"
                  style={{ color: 'var(--brand-secondary-text)' }}
                >
                  {moved ? `was ${Math.round(knob.default * 100)}%` : 'baseline'}
                </span>
              </div>
              {error && (
                <div
                  className="text-[11.5px] mt-0.5"
                  style={{ color: 'var(--brand-deep-red)', marginLeft: '6.75rem' }}
                >
                  {error}
                </div>
              )}
            </div>
          );
        })}
        <div className="text-[12px]" style={{ color: 'var(--brand-secondary-text)' }}>
          Anything below grade C is a D.
        </div>
      </div>
    </div>
  );
}
