import { useState } from 'react';
import { AlertTriangle, ChevronDown } from 'lucide-react';
import { type HistoryEntry, type Knob, formatValue, timeAgo } from './types';

// ---------------------------------------------------------------------------
// Configuration history.
//
// Who changed the lender's risk appetite, when, from what, and why. Every
// save writes an entry server-side; this only reads them.
//
// The scope note at the bottom matters: this is the operator trail for the
// settings screen, capped at the last fifty changes. It is not the statutory
// record of how a case was judged — that lives on the case itself, which
// carries an immutable snapshot of the thresholds and the configuration
// version it was appraised under, and is never rewritten when policy moves.
// ---------------------------------------------------------------------------

export function HistoryPanel({
  history,
  knobs,
}: {
  history: HistoryEntry[];
  knobs: Knob[];
}) {
  const [open, setOpen] = useState<number | null>(null);
  const knobByKey = new Map(knobs.map((k) => [k.key, k]));

  return (
    <section
      className="rounded-lg border p-3"
      style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
    >
      <h3 className="text-[12px] font-semibold mb-2">Change history</h3>

      {history.length === 0 ? (
        <p className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
          No changes recorded. The desk is running the settings it shipped with.
        </p>
      ) : (
        <div className="space-y-0.5">
          {history.slice(0, 12).map((entry) => {
            const expanded = open === entry.version;
            return (
              <div key={entry.version}>
                <button
                  type="button"
                  onClick={() => setOpen(expanded ? null : entry.version)}
                  aria-expanded={expanded}
                  className="w-full flex items-baseline gap-2 py-1 text-left text-[11px] hover:bg-primary/5 rounded px-1"
                >
                  <span
                    className="font-semibold flex-shrink-0 w-7"
                    style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--brand-deep-red)' }}
                  >
                    v{entry.version}
                  </span>
                  <span className="flex-1 min-w-0 truncate">
                    <span className="capitalize">{entry.template}</span>
                    {entry.changed.length > 0 && (
                      <span style={{ color: 'var(--brand-secondary-text)' }}>
                        {' · '}
                        {entry.changed.length} {entry.changed.length === 1 ? 'setting' : 'settings'}
                      </span>
                    )}
                    {entry.note && (
                      <span style={{ color: 'var(--brand-secondary-text)' }}> · {entry.note}</span>
                    )}
                  </span>
                  <span className="flex-shrink-0 text-[10px]" style={{ color: 'var(--brand-secondary-text)' }}>
                    {timeAgo(entry.at)}
                  </span>
                  <ChevronDown
                    className="w-3 h-3 flex-shrink-0 transition-transform duration-200"
                    style={{
                      transform: expanded ? 'rotate(180deg)' : 'none',
                      color: 'var(--brand-secondary-text)',
                    }}
                  />
                </button>

                {expanded && (
                  <div className="pl-8 pr-1 pb-2 space-y-1 text-[10px]">
                    <div style={{ color: 'var(--brand-secondary-text)' }}>
                      {entry.by} · {new Date(entry.at).toLocaleString('en-IN')}
                      {entry.previous_version ? ` · replaced v${entry.previous_version}` : ''}
                    </div>
                    {entry.changed.length === 0 ? (
                      <div style={{ color: 'var(--brand-secondary-text)' }}>
                        Re-saved with no value changed.
                      </div>
                    ) : (
                      entry.changed.map((key) => {
                        const knob = knobByKey.get(key);
                        if (!knob) return null;
                        return (
                          <div key={key} className="flex items-baseline justify-between gap-2">
                            <span className="truncate">{knob.label}</span>
                            <span className="flex-shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
                              <span style={{ color: 'var(--brand-secondary-text)' }}>
                                {formatValue(knob.unit, entry.changed_from[key])}
                              </span>
                              {' \u2192 '}
                              <span className="font-semibold">
                                {formatValue(knob.unit, entry.values[key])}
                              </span>
                            </span>
                          </div>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div
        className="flex items-start gap-1.5 mt-2 pt-2 border-t text-[10px]"
        style={{ borderColor: 'var(--brand-border)', color: 'var(--brand-secondary-text)' }}
      >
        <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
        <span>
          Operator trail for this screen, last 50 changes. Each case separately records the exact
          thresholds and configuration version it was appraised under, and that record is never
          rewritten when policy moves.
        </span>
      </div>
    </section>
  );
}
