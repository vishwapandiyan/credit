import { useState } from 'react';
import { AlertCircle, Info, Undo2 } from 'lucide-react';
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
// The threshold controls.
//
// Slider plus number box on every row, not one or the other. The slider is
// what makes a threshold legible: it shows the permitted band, a tick where
// the industry baseline sits, and how far the current setting has travelled
// from it. The number box is there for when the exact figure is already known
// from a policy paper.
//
// Two per row on a wide screen, so nine settings fill the width instead of
// running down a narrow strip and leaving the rest of the page empty.
//
// Explanations stay collapsed behind the info button. An officer who knows
// what a debt-service floor is should not have to read past three sentences to
// reach the next control.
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

export function ThresholdGrid({
  knobs,
  groups,
  values,
  baseline,
  errors,
  editable,
  onChange,
  onResetKnob,
}: Props) {
  const [explaining, setExplaining] = useState<string | null>(null);

  // One flat grid rather than a section per group. Five groups holding one or
  // two settings each produced five headings and a half-empty row under most
  // of them; the group now rides above each control as a caption, which keeps
  // the categorisation and fills the width.
  const ordered = groups.flatMap((group) => knobs.filter((k) => k.group === group));

  return (
    <div className="grid gap-x-8 gap-y-5 lg:grid-cols-2 2xl:grid-cols-3">
      {ordered.map((knob) => (
        <ThresholdControl
          key={knob.key}
          knob={knob}
          value={values[knob.key]}
          unsaved={Math.abs(values[knob.key] - baseline[knob.key]) > 1e-9}
          error={errors.find((e) => e.field === knob.key)?.message}
          editable={editable}
          explaining={explaining === knob.key}
          onToggleExplain={() => setExplaining(explaining === knob.key ? null : knob.key)}
          onChange={(v) => onChange(knob.key, v)}
          onReset={() => onResetKnob(knob.key)}
        />
      ))}
    </div>
  );
}

function ThresholdControl({
  knob,
  value,
  unsaved,
  error,
  editable,
  explaining,
  onToggleExplain,
  onChange,
  onReset,
}: {
  knob: Knob;
  value: number;
  unsaved: boolean;
  error?: string;
  editable: boolean;
  explaining: boolean;
  onToggleExplain: () => void;
  onChange: (value: number) => void;
  onReset: () => void;
}) {
  const offBaseline = Math.abs(value - knob.default) > 1e-9;
  const tighter = (knob.stricter === 'up') === (value > knob.default);
  const span = knob.maximum - knob.minimum;
  const basePercent = span > 0 ? ((knob.default - knob.minimum) / span) * 100 : 0;
  const fillPercent = span > 0 ? ((value - knob.minimum) / span) * 100 : 0;
  const loose = offBaseline && !tighter;

  return (
    <div
      className="relative pl-3"
      style={{
        // An unsaved row carries a coloured edge. One quiet signal, repeated
        // in the footer count, rather than a badge on every line.
        boxShadow: unsaved ? 'inset 3px 0 0 0 var(--brand-deep-red)' : 'inset 3px 0 0 0 transparent',
      }}
    >
      {/* Group caption, so categorisation survives the flat grid */}
      <div className="text-[10.5px] mb-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
        {knob.group}
      </div>

      {/* Label and value */}
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-[13.5px] truncate">{knob.label}</span>
          <button
            type="button"
            onClick={onToggleExplain}
            aria-expanded={explaining}
            aria-label={`What ${knob.label} does`}
            className="flex-shrink-0 p-0.5 rounded hover:bg-primary/10"
          >
            <Info
              className="w-3.5 h-3.5"
              style={{ color: explaining ? 'var(--brand-deep-red)' : 'var(--brand-secondary-text)' }}
            />
          </button>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {offBaseline && (
            <span
              className="text-[10px] font-medium px-1.5 py-0.5 rounded"
              style={{
                background: tighter ? 'hsl(6 86% 39% / 0.1)' : 'hsl(35 80% 45% / 0.18)',
                color: tighter ? 'var(--brand-deep-red)' : 'hsl(35 72% 30%)',
              }}
            >
              {tighter ? 'stricter' : 'looser'}
            </span>
          )}

          {editable ? (
            <div className="flex items-center">
              <input
                type="number"
                value={toInput(knob.unit, value)}
                min={toInput(knob.unit, knob.minimum)}
                max={toInput(knob.unit, knob.maximum)}
                step={inputStep(knob)}
                aria-label={knob.label}
                aria-invalid={Boolean(error)}
                onChange={(e) => {
                  if (e.target.value === '') return;
                  const entered = Number(e.target.value);
                  if (!Number.isFinite(entered)) return;
                  onChange(fromInput(knob.unit, entered));
                }}
                className="w-[4.5rem] text-right text-[19px] font-semibold px-1.5 py-0.5 rounded border"
                style={{
                  fontVariantNumeric: 'tabular-nums',
                  borderColor: error ? 'var(--brand-deep-red)' : 'transparent',
                  background: error ? 'hsl(6 86% 39% / 0.05)' : 'transparent',
                }}
              />
              <span className="text-[14px]" style={{ color: 'var(--brand-secondary-text)' }}>
                {inputSuffix(knob.unit)}
              </span>
            </div>
          ) : (
            <span className="text-[19px] font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatValue(knob.unit, value)}
            </span>
          )}

          <button
            type="button"
            onClick={onReset}
            disabled={!editable || !offBaseline}
            title={`Reset to ${formatValue(knob.unit, knob.default)}`}
            aria-label={`Reset ${knob.label}`}
            className="p-1 rounded hover:bg-primary/10 disabled:opacity-0 disabled:pointer-events-none"
          >
            <Undo2 className="w-3.5 h-3.5" style={{ color: 'var(--brand-secondary-text)' }} />
          </button>
        </div>
      </div>

      {/* Slider, with the baseline marked on the track */}
      <div className="relative">
        <input
          type="range"
          className="policy-slider"
          data-loose={loose ? 'true' : 'false'}
          min={knob.minimum}
          max={knob.maximum}
          step={knob.step}
          value={value}
          disabled={!editable}
          aria-label={`${knob.label} slider`}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{
            // Chrome has no ::-moz-range-progress equivalent, so the filled
            // portion is painted as a background gradient on the input.
            background: `linear-gradient(to right,
              ${loose ? 'hsl(35 80% 45%)' : 'var(--brand-deep-red)'} 0%,
              ${loose ? 'hsl(35 80% 45%)' : 'var(--brand-deep-red)'} ${fillPercent}%,
              var(--brand-border) ${fillPercent}%,
              var(--brand-border) 100%)`,
            backgroundSize: '100% 6px',
            backgroundPosition: 'center',
            backgroundRepeat: 'no-repeat',
            borderRadius: '3px',
          }}
        />
        <span
          className="policy-baseline-tick"
          style={{ left: `${basePercent}%` }}
          aria-hidden="true"
        />
      </div>

      {/* Band ends and the baseline figure */}
      <div
        className="flex items-center justify-between mt-0.5 text-[11px]"
        style={{ color: 'var(--brand-secondary-text)', fontVariantNumeric: 'tabular-nums' }}
      >
        <span>
          {toInput(knob.unit, knob.minimum)}
          {inputSuffix(knob.unit)}
        </span>
        <span>baseline {formatValue(knob.unit, knob.default)}</span>
        <span>
          {toInput(knob.unit, knob.maximum)}
          {inputSuffix(knob.unit)}
        </span>
      </div>

      {error && (
        <div
          className="flex items-start gap-1.5 mt-1 text-[11.5px]"
          style={{ color: 'var(--brand-deep-red)' }}
        >
          <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {explaining && (
        <div
          className="mt-2 p-2.5 rounded text-[12px] space-y-1"
          style={{ background: 'var(--brand-warm-white)' }}
        >
          <p>
            <span className="font-semibold">Raise it</span> {knob.raising}
          </p>
          <p>
            <span className="font-semibold">Lower it</span> {knob.lowering}
          </p>
          <p style={{ color: 'var(--brand-secondary-text)' }}>{knob.rationale}</p>
        </div>
      )}
    </div>
  );
}
