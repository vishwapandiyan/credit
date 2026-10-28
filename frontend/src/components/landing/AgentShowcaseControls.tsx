import { ChevronLeft, ChevronRight } from 'lucide-react';
import { AGENTS } from './agents';

interface AgentShowcaseControlsProps {
  activeIndex: number;
  onSelect: (index: number) => void;
  onPrev: () => void;
  onNext: () => void;
}

/**
 * The read-out for whichever agent is active in the orbit. Sits on glass over
 * the ink field, so it reads as a panel floating above the orbit rather than
 * another card stacked under it.
 */
export function AgentShowcaseControls({
  activeIndex,
  onSelect,
  onPrev,
  onNext,
}: AgentShowcaseControlsProps) {
  const agent = AGENTS[activeIndex];
  const Icon = agent.icon;

  return (
    <div className="glass rounded-2xl p-5 w-full max-w-md">
      <div className="flex items-start gap-3.5">
        <div
          className="grid place-items-center w-11 h-11 rounded-xl flex-shrink-0"
          style={{ background: 'var(--brand-pale-yellow)' }}
        >
          <Icon className="w-5 h-5" style={{ color: '#2A0703' }} />
        </div>

        <div className="min-w-0 flex-1">
          <div
            className="text-[11px] font-medium tabular-nums mb-0.5"
            style={{ color: 'rgba(255,252,245,0.5)' }}
          >
            Agent {agent.number} of 07
          </div>
          {/* aria-live so stepping through with the arrows is announced,
              since the visible change is the only feedback otherwise. */}
          <h3
            className="text-base font-semibold leading-tight"
            style={{ color: 'var(--brand-warm-white)' }}
            aria-live="polite"
          >
            {agent.name}
          </h3>
          <p className="text-sm leading-snug mt-1.5" style={{ color: 'rgba(255,252,245,0.68)' }}>
            {agent.description}
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between mt-5">
        <ControlButton label="Previous agent" onClick={onPrev}>
          <ChevronLeft className="w-4 h-4" />
        </ControlButton>

        <div className="flex items-center gap-1.5" role="tablist" aria-label="Choose an agent">
          {AGENTS.map((a, i) => {
            const active = i === activeIndex;
            return (
              <button
                key={a.id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Agent ${a.number}: ${a.name}`}
                onClick={() => onSelect(i)}
                className="rounded-full transition-all duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                style={{
                  width: active ? 22 : 7,
                  height: 7,
                  background: active ? 'var(--brand-pale-yellow)' : 'rgba(255,252,245,0.26)',
                  outlineColor: 'var(--brand-pale-yellow)',
                }}
              />
            );
          })}
        </div>

        <ControlButton label="Next agent" onClick={onNext}>
          <ChevronRight className="w-4 h-4" />
        </ControlButton>
      </div>
    </div>
  );
}

function ControlButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid place-items-center w-8 h-8 rounded-full glass-quiet transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 hover:bg-white/10"
      style={{ color: 'rgba(255,252,245,0.8)', outlineColor: 'var(--brand-pale-yellow)' }}
    >
      {children}
    </button>
  );
}
