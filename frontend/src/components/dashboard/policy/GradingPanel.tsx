import { AlertTriangle } from 'lucide-react';
import { type GradingLadder, type Knob } from './types';

// ---------------------------------------------------------------------------
// How the grade is set.
//
// The honest version. With a small rule count a pass rate can only land on a
// few discrete values, so some letters may be mathematically out of reach —
// at three rules and a 70% B threshold, 2 of 3 is 66.7% and grade B can never
// occur. That was true of the previous browser-side grading too, silently.
// The console states it and names the fix.
// ---------------------------------------------------------------------------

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
  const bands: Array<[string, string]> = [
    ['A', 'grade_band_a'],
    ['B', 'grade_band_b'],
    ['C', 'grade_band_c'],
  ];
  const knobByKey = new Map(knobs.map((k) => [k.key, k]));
  const errorFor = (key: string) => errors.find((e) => e.field === key)?.message;

  return (
    <section
      className="rounded-lg border p-3"
      style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
    >
      <h3 className="text-[12px] font-semibold">Credit grade</h3>
      <p className="text-[10px] mb-2" style={{ color: 'var(--brand-secondary-text)' }}>
        {grading.rule_count} policy checks run per case. The share that pass sets the letter, which
        is recorded on the case at appraisal.
      </p>

      {/* Every outcome a case can actually score. */}
      <div className="flex gap-1 mb-2">
        {grading.outcomes.map((outcome) => (
          <div
            key={outcome.passed}
            className="flex-1 py-1.5 rounded text-center"
            style={{ background: 'var(--brand-warm-white)' }}
          >
            <div className="text-[15px] font-semibold leading-none" style={{ color: 'var(--brand-deep-red)' }}>
              {outcome.grade}
            </div>
            <div className="text-[9px] mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
              {outcome.passed}/{outcome.of}
            </div>
          </div>
        ))}
      </div>

      {grading.unreachable_grades.length > 0 && (
        <div
          className="flex items-start gap-1.5 mb-2 p-2 rounded text-[10px]"
          style={{ background: 'hsl(50 80% 55% / 0.2)' }}
        >
          <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" style={{ color: 'hsl(35 72% 30%)' }} />
          <span>
            Grade {grading.unreachable_grades.join(' and ')} cannot occur: no combination of{' '}
            {grading.rule_count} passes lands in that band. Lower the threshold or add a policy rule.
          </span>
        </div>
      )}

      <div className="space-y-1">
        {bands.map(([grade, key]) => {
          const knob = knobByKey.get(key);
          if (!knob) return null;
          const error = errorFor(key);
          return (
            <div key={key}>
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span>Grade {grade} from</span>
                <div className="flex items-center gap-1.5">
                  {editable ? (
                    <input
                      type="number"
                      value={Math.round(values[key] * 100)}
                      min={Math.round(knob.minimum * 100)}
                      max={Math.round(knob.maximum * 100)}
                      step={5}
                      aria-label={`Grade ${grade} threshold`}
                      aria-invalid={Boolean(error)}
                      onChange={(e) => {
                        const entered = Number(e.target.value);
                        if (e.target.value === '' || !Number.isFinite(entered)) return;
                        onChange(key, entered / 100);
                      }}
                      className="w-14 text-right text-[11px] font-semibold px-1.5 py-0.5 rounded border"
                      style={{
                        fontVariantNumeric: 'tabular-nums',
                        borderColor: error ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                      }}
                    />
                  ) : (
                    <span className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {Math.round(values[key] * 100)}
                    </span>
                  )}
                  <span className="text-[10px] w-16" style={{ color: 'var(--brand-secondary-text)' }}>
                    % · was {Math.round(knob.default * 100)}%
                  </span>
                </div>
              </div>
              {error && (
                <div className="text-[10px] mt-0.5" style={{ color: 'var(--brand-deep-red)' }}>
                  {error}
                </div>
              )}
            </div>
          );
        })}
        <div className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
          Grade D below that
        </div>
      </div>
    </section>
  );
}
