import { useState } from 'react';
import { AlertCircle, ChevronRight, Undo2 } from 'lucide-react';
import {
  type Knob,
  type ValidationError,
  formatValue,
  fromInput,
  inputStep,
  inputSuffix,
  toInput,
} from './types';

// ---------------------------------------------------------------------------
// The threshold schedule.
//
// Deliberately a rate card, not a stack of cards: hairline rows, one value
// column, figures in tabular numerals so the decimal points line up down the
// page. That is how a credit policy document is actually laid out, and it lets
// nine settings sit in the space four sliders used to take.
//
// Each row is a typed numeric input rather than a slider. A slider is the
// wrong instrument for a lending threshold — an administrator setting a debt
// service floor has an exact figure in mind from a policy paper, and dragging
// to land on 1.35 is a worse experience than typing it. Validation then has
// something real to reject, which a range input can never produce.
// ---------------------------------------------------------------------------

interface Props {
  knobs: Knob[];
  groups: string[];
  values: Record<string, number>;
  baseline: Record<string, number>;
  errors: ValidationError[];
  editable: boolean;
  onChange: (key: string, value: number) => void;
  onResetKnob: (key: string) => void;
}

export function ThresholdTable({
  knobs,
  groups,
  values,
  baseline,
  errors,
  editable,
  onChange,
  onResetKnob,
}: Props) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const errorFor = (key: string) => errors.find((e) => e.field === key)?.message;

  return (
    <div
      className="rounded-lg border overflow-hidden"
      style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
    >
      {/* Column headings, so the numbers down the page are self-explaining. */}
      <div
        className="grid items-center gap-3 px-3 py-1.5 text-[10px] font-medium border-b"
        style={{
          gridTemplateColumns: 'minmax(0,1fr) 5.5rem 4rem 6.5rem 1.5rem',
          borderColor: 'var(--brand-border)',
          background: 'var(--brand-warm-white)',
          color: 'var(--brand-secondary-text)',
        }}
      >
        <span>Threshold</span>
        <span className="text-right">In force</span>
        <span className="text-right">Baseline</span>
        <span className="text-right">Permitted</span>
        <span />
      </div>

      {groups.map((group) => {
        const rows = knobs.filter((k) => k.group === group);
        if (!rows.length) return null;
        return (
          <div key={group}>
            <div
              className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wide border-b"
              style={{
                background: 'var(--brand-warm-white)',
                borderColor: 'var(--brand-border)',
                color: 'var(--brand-secondary-text)',
                letterSpacing: '0.04em',
              }}
            >
              {group}
            </div>

            {rows.map((knob) => {
              const value = values[knob.key];
              const base = baseline[knob.key];
              const moved = Math.abs(value - base) > 1e-9;
              const offDefault = Math.abs(value - knob.default) > 1e-9;
              const tighter = (knob.stricter === 'up') === (value > knob.default);
              const error = errorFor(knob.key);
              const open = expanded === knob.key;

              return (
                <div
                  key={knob.key}
                  className="border-b last:border-b-0"
                  style={{
                    borderColor: 'var(--brand-border)',
                    // A row with a pending edit carries a left edge, which is
                    // how the page shows what is unsaved without a badge on
                    // every line.
                    boxShadow: moved ? 'inset 3px 0 0 0 var(--brand-deep-red)' : undefined,
                    background: error ? 'hsl(6 86% 39% / 0.04)' : undefined,
                  }}
                >
                  <div
                    className="grid items-center gap-3 px-3 py-1.5"
                    style={{ gridTemplateColumns: 'minmax(0,1fr) 5.5rem 4rem 6.5rem 1.5rem' }}
                  >
                    <button
                      type="button"
                      onClick={() => setExpanded(open ? null : knob.key)}
                      aria-expanded={open}
                      className="flex items-center gap-1 min-w-0 text-left"
                    >
                      <ChevronRight
                        className="w-3 h-3 flex-shrink-0 transition-transform duration-200"
                        style={{
                          transform: open ? 'rotate(90deg)' : 'none',
                          color: 'var(--brand-secondary-text)',
                        }}
                      />
                      <span className="text-[13px] truncate">{knob.label}</span>
                      {offDefault && (
                        <span
                          className="text-[9px] px-1 rounded flex-shrink-0 hidden md:inline"
                          style={{
                            background: tighter ? 'hsl(6 86% 39% / 0.1)' : 'hsl(50 80% 55% / 0.3)',
                            color: tighter ? 'var(--brand-deep-red)' : 'hsl(35 72% 30%)',
                          }}
                        >
                          {tighter ? 'tight' : 'loose'}
                        </span>
                      )}
                    </button>

                    {editable ? (
                      <input
                        type="number"
                        value={toInput(knob.unit, value)}
                        min={toInput(knob.unit, knob.minimum)}
                        max={toInput(knob.unit, knob.maximum)}
                        step={inputStep(knob)}
                        aria-label={knob.label}
                        aria-invalid={Boolean(error)}
                        onChange={(e) => {
                          const entered = Number(e.target.value);
                          if (e.target.value === '' || !Number.isFinite(entered)) return;
                          onChange(knob.key, fromInput(knob.unit, entered));
                        }}
                        className="w-full text-right text-[13px] font-semibold px-1.5 py-0.5 rounded border"
                        style={{
                          fontVariantNumeric: 'tabular-nums',
                          borderColor: error ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                          background: 'var(--brand-card-white)',
                        }}
                      />
                    ) : (
                      <span
                        className="text-right text-[13px] font-semibold"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      >
                        {formatValue(knob.unit, value)}
                      </span>
                    )}

                    <span
                      className="text-right text-[11px]"
                      style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--brand-secondary-text)' }}
                    >
                      {formatValue(knob.unit, knob.default)}
                    </span>

                    <span
                      className="text-right text-[11px]"
                      style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--brand-secondary-text)' }}
                    >
                      {toInput(knob.unit, knob.minimum)}–{toInput(knob.unit, knob.maximum)}
                      {inputSuffix(knob.unit)}
                    </span>

                    {editable && offDefault ? (
                      <button
                        type="button"
                        onClick={() => onResetKnob(knob.key)}
                        title={`Reset to baseline ${formatValue(knob.unit, knob.default)}`}
                        aria-label={`Reset ${knob.label} to baseline`}
                        className="justify-self-end p-0.5 rounded hover:bg-primary/10"
                      >
                        <Undo2 className="w-3 h-3" style={{ color: 'var(--brand-secondary-text)' }} />
                      </button>
                    ) : (
                      <span />
                    )}
                  </div>

                  {error && (
                    <div
                      className="flex items-start gap-1.5 px-3 pb-1.5 text-[11px]"
                      style={{ color: 'var(--brand-deep-red)' }}
                    >
                      <AlertCircle className="w-3 h-3 mt-0.5 flex-shrink-0" />
                      <span>{error}</span>
                    </div>
                  )}

                  {open && (
                    <div className="px-3 pb-2 pl-7 space-y-1.5 text-[11px]" style={{ maxWidth: '70ch' }}>
                      <p style={{ color: 'var(--brand-secondary-text)' }}>{knob.rationale}</p>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        <div className="p-2 rounded" style={{ background: 'var(--brand-warm-white)' }}>
                          <span className="font-semibold">Raise</span> {knob.raising}
                        </div>
                        <div className="p-2 rounded" style={{ background: 'var(--brand-warm-white)' }}>
                          <span className="font-semibold">Lower</span> {knob.lowering}
                        </div>
                      </div>
                      <div style={{ color: 'var(--brand-secondary-text)' }}>
                        {knob.rules.length > 0 && (
                          <>Policy check: {knob.rules.join(', ')}. </>
                        )}
                        {knob.agents.length > 0 && <>Read by {knob.agents.length} agents. </>}
                        {knob.gates_computation && (
                          <>Gates whether the figure is computed at all, not only whether it passes.</>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
