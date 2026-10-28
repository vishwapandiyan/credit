import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { type HistoryEntry, type Knob, formatValue, timeAgo } from './types';

// ---------------------------------------------------------------------------
// Configuration history.
//
// Closed by default. It is a compliance record, consulted occasionally, so it
// does not deserve permanent space above the controls an officer came here to
// use. Open it and each version expands to show which settings moved and from
// what.
//
// Scope: this is the operator trail for this screen, last 50 changes. It is
// not the record of how a case was judged — each case carries its own
// immutable snapshot of the thresholds and configuration version it was
// appraised under.
// ---------------------------------------------------------------------------

export function HistoryPanel({ history, knobs }: { history: HistoryEntry[]; knobs: Knob[] }) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const knobByKey = new Map(knobs.map((k) => [k.key, k]));

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex items-center gap-2 text-[13px] font-semibold py-1"
      >
        <ChevronDown
          className="w-4 h-4 transition-transform duration-200"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(-90deg)' }}
        />
        Change history
        <span className="font-normal text-[12px]" style={{ color: 'var(--brand-secondary-text)' }}>
          {history.length === 0
            ? 'no changes yet'
            : `${history.length} ${history.length === 1 ? 'version' : 'versions'}`}
        </span>
      </button>

      {open && (
        <div className="mt-2 pl-6">
          {history.length === 0 ? (
            <p className="text-[12.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
              This desk is running the settings it shipped with.
            </p>
          ) : (
            <>
              <div className="space-y-0.5 max-w-2xl">
                {history.slice(0, 15).map((entry) => {
                  const isOpen = expanded === entry.version;
                  return (
                    <div key={entry.version}>
                      <button
                        type="button"
                        onClick={() => setExpanded(isOpen ? null : entry.version)}
                        aria-expanded={isOpen}
                        className="w-full flex items-baseline gap-2.5 py-1 px-1.5 rounded text-left text-[12.5px] hover:bg-primary/5"
                      >
                        <span
                          className="font-semibold w-8 flex-shrink-0"
                          style={{ fontVariantNumeric: 'tabular-nums', color: 'var(--brand-deep-red)' }}
                        >
                          v{entry.version}
                        </span>
                        <span className="capitalize w-24 flex-shrink-0 truncate">{entry.template}</span>
                        <span className="flex-1 min-w-0 truncate" style={{ color: 'var(--brand-secondary-text)' }}>
                          {entry.note || `${entry.changed.length} changed`}
                        </span>
                        <span className="flex-shrink-0 text-[11.5px]" style={{ color: 'var(--brand-secondary-text)' }}>
                          {entry.by} · {timeAgo(entry.at)}
                        </span>
                      </button>

                      {isOpen && (
                        <div className="pl-11 pr-1.5 pb-2 pt-0.5 space-y-0.5 text-[11.5px] max-w-md">
                          {entry.changed.length === 0 ? (
                            <div style={{ color: 'var(--brand-secondary-text)' }}>
                              Re-saved with nothing changed.
                            </div>
                          ) : (
                            entry.changed.map((key) => {
                              const knob = knobByKey.get(key);
                              if (!knob) return null;
                              return (
                                <div key={key} className="flex items-baseline justify-between gap-3">
                                  <span className="truncate">{knob.label}</span>
                                  <span className="flex-shrink-0" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    <span style={{ color: 'var(--brand-secondary-text)' }}>
                                      {formatValue(knob.unit, entry.changed_from[key])}
                                    </span>
                                    {' \u2192 '}
                                    <span className="font-semibold">{formatValue(knob.unit, entry.values[key])}</span>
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
              <p className="text-[11px] mt-2" style={{ color: 'var(--brand-secondary-text)' }}>
                Last 50 changes. Each appraised case separately records the thresholds it was judged
                under, and that record is never rewritten.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
