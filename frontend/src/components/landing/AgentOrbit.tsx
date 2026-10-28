import { useMemo } from 'react';
import { FileText } from 'lucide-react';
import { AGENTS, type AgentDefinition } from './agents';
import { ROTATION_PERIOD_SECONDS } from './orbitTiming';
import { useReducedMotion } from '../../lib/motion';

// ---------------------------------------------------------------------------
// The seven-agent orbit, set on the ink field.
//
// Motion:
//  * The ring carrying the nodes rotates continuously (CSS), and each node's
//    inner wrapper counter-rotates at the same period so icons and numbers
//    stay upright. Two opposing animations of equal duration cancel rotation
//    while preserving position.
//  * A light arc travels the node ring, showing work passing from one agent
//    to the next. Its dash geometry is computed from the real circumference
//    and driven by SVG SMIL rather than a CSS keyframe, so the loop closes
//    exactly instead of drifting against a hardcoded dash length.
//
// Which agent is active is separate React state driven by the controls
// below the orbit, so the spin stays cheap and never fights the content.
// ---------------------------------------------------------------------------

const VIEWPORT = 460;
const CENTER = VIEWPORT / 2;
const NODE_RADIUS = 190;
const RADIUS_PERCENT = (NODE_RADIUS / VIEWPORT) * 100;

/** Exact circumference, so the travelling dash loops without a seam. */
const RING_CIRCUMFERENCE = 2 * Math.PI * NODE_RADIUS;

interface AgentOrbitProps {
  activeIndex: number;
  onSelect: (index: number) => void;
  paused: boolean;
}

export function AgentOrbit({ activeIndex, onSelect, paused }: AgentOrbitProps) {
  const reducedMotion = useReducedMotion();
  const nodeCount = AGENTS.length;

  const positions = useMemo(
    () =>
      AGENTS.map((_, i) => {
        // Start at the top and distribute evenly around the circle.
        const angleDeg = -90 + (360 / nodeCount) * i;
        const angleRad = (angleDeg * Math.PI) / 180;
        return {
          xPercent: 50 + Math.cos(angleRad) * RADIUS_PERCENT,
          yPercent: 50 + Math.sin(angleRad) * RADIUS_PERCENT,
        };
      }),
    [nodeCount],
  );

  const spinning = !paused && !reducedMotion;

  return (
    <div
      className="relative mx-auto"
      // Percentage-based geometry throughout, so the whole orbit scales with
      // its container instead of overflowing on narrow screens.
      style={{ width: 'min(460px, 100%)', aspectRatio: '1 / 1' }}
      role="group"
      aria-label="Seven specialist agents working a case"
    >
      {/* Static rings and the travelling pulse */}
      <svg
        className="absolute inset-0 w-full h-full"
        viewBox={`0 0 ${VIEWPORT} ${VIEWPORT}`}
        fill="none"
        aria-hidden="true"
      >
        <circle cx={CENTER} cy={CENTER} r="208" stroke="rgba(255,252,245,0.07)" strokeWidth="1" />
        <circle
          cx={CENTER}
          cy={CENTER}
          r={NODE_RADIUS}
          stroke="rgba(255,252,245,0.14)"
          strokeWidth="1"
        />
        <circle
          cx={CENTER}
          cy={CENTER}
          r="132"
          stroke="rgba(255,252,245,0.07)"
          strokeWidth="1"
          strokeDasharray="2 8"
        />

        {/* The light travelling between agents. Dash length is a fraction of
            the true circumference and the offset animates exactly one full
            circumference, so there is no jump at the loop point. */}
        {!reducedMotion && (
          <circle
            cx={CENTER}
            cy={CENTER}
            r={NODE_RADIUS}
            stroke="var(--brand-pale-yellow)"
            strokeWidth="2"
            strokeLinecap="round"
            strokeDasharray={`${RING_CIRCUMFERENCE * 0.09} ${RING_CIRCUMFERENCE * 0.91}`}
            opacity="0.85"
          >
            <animate
              attributeName="stroke-dashoffset"
              from="0"
              to={-RING_CIRCUMFERENCE}
              dur="5s"
              repeatCount="indefinite"
            />
          </circle>
        )}
      </svg>

      {/* Connectors from the centre to each node, in the same percentage
          space the nodes use, so they never detach at any container size. */}
      <svg
        className="absolute inset-0 w-full h-full pointer-events-none"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {positions.map((pos, i) => {
          const isActive = i === activeIndex;
          return (
            <path
              key={AGENTS[i].id}
              d={`M 50 50 L ${pos.xPercent} ${pos.yPercent}`}
              stroke={isActive ? 'var(--brand-pale-yellow)' : 'rgba(255,252,245,0.1)'}
              strokeWidth={isActive ? 0.4 : 0.2}
              vectorEffect="non-scaling-stroke"
              className="transition-all duration-500"
            />
          );
        })}
      </svg>

      {/* Rotating ring carrying the nodes */}
      <div
        className="absolute inset-0 orbit-spin"
        style={{
          animationDuration: `${ROTATION_PERIOD_SECONDS}s`,
          animationPlayState: spinning ? 'running' : 'paused',
        }}
      >
        {positions.map((pos, i) => (
          <OrbitNode
            key={AGENTS[i].id}
            agent={AGENTS[i]}
            xPercent={pos.xPercent}
            yPercent={pos.yPercent}
            isActive={i === activeIndex}
            spinning={spinning}
            onSelect={() => onSelect(i)}
          />
        ))}
      </div>

      <CentralDocument />
    </div>
  );
}

function OrbitNode({
  agent,
  xPercent,
  yPercent,
  isActive,
  spinning,
  onSelect,
}: {
  agent: AgentDefinition;
  xPercent: number;
  yPercent: number;
  isActive: boolean;
  spinning: boolean;
  onSelect: () => void;
}) {
  const Icon = agent.icon;

  return (
    <div className="absolute" style={{ left: `${xPercent}%`, top: `${yPercent}%`, width: 0, height: 0 }}>
      {/* Counter-rotation keeps the button upright while the ring turns. */}
      <div
        className="orbit-spin-counter"
        style={{
          animationDuration: `${ROTATION_PERIOD_SECONDS}s`,
          animationPlayState: spinning ? 'running' : 'paused',
          transform: 'translate(-50%, -50%)',
        }}
      >
        <button
          type="button"
          onClick={onSelect}
          aria-pressed={isActive}
          aria-label={`Agent ${agent.number}: ${agent.name}`}
          className={`group relative grid place-items-center rounded-2xl transition-all duration-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 ${
            isActive ? 'w-16 h-16 node-glow' : 'w-12 h-12 glass-quiet hover:scale-110'
          }`}
          style={{
            outlineColor: 'var(--brand-pale-yellow)',
            ...(isActive
              ? {
                  background: 'var(--brand-pale-yellow)',
                  border: '1px solid var(--brand-pale-yellow)',
                  boxShadow: '0 12px 32px -10px rgba(0,0,0,0.6)',
                }
              : {}),
          }}
        >
          <Icon
            className={isActive ? 'w-6 h-6' : 'w-4 h-4'}
            style={{ color: isActive ? '#2A0703' : 'rgba(255,252,245,0.72)' }}
          />
          <span
            className="absolute -top-1.5 -right-1.5 grid place-items-center rounded-full text-[9px] font-semibold w-5 h-5 tabular-nums"
            style={{
              background: isActive ? '#2A0703' : 'rgba(42,7,3,0.8)',
              color: isActive ? 'var(--brand-pale-yellow)' : 'rgba(255,252,245,0.6)',
              border: '1px solid rgba(255,252,245,0.16)',
            }}
          >
            {agent.number}
          </span>
        </button>
      </div>
    </div>
  );
}

/** The case file at the centre. Never rotates. */
function CentralDocument() {
  return (
    <div
      className="absolute grid place-items-center"
      style={{ left: '50%', top: '50%', transform: 'translate(-50%, -50%)', width: '42%', height: '42%' }}
    >
      <div className="glass rounded-2xl w-full h-full grid place-items-center text-center px-4">
        <div>
          <div className="relative w-14 h-16 mx-auto mb-3">
            <div
              className="absolute inset-0 rounded-md rotate-6"
              style={{ background: 'rgba(248,233,154,0.22)' }}
            />
            <div
              className="absolute inset-0 rounded-md -rotate-3"
              style={{ background: 'rgba(152,177,93,0.2)' }}
            />
            <div
              className="absolute inset-0 rounded-md grid content-start gap-1.5 p-2.5"
              style={{ background: 'var(--brand-warm-white)' }}
            >
              <FileText className="w-3 h-3" style={{ color: 'var(--brand-deep-red)' }} />
              <span className="block h-[2px] w-full rounded-full" style={{ background: 'var(--brand-deep-red)', opacity: 0.75 }} />
              <span className="block h-[2px] w-4/5 rounded-full" style={{ background: '#D8D2C4' }} />
              <span className="block h-[2px] w-full rounded-full" style={{ background: '#D8D2C4' }} />
              <span className="block h-[2px] w-3/5 rounded-full" style={{ background: 'var(--brand-sage-green)', opacity: 0.8 }} />
            </div>
          </div>
          <div className="text-xs font-semibold leading-tight" style={{ color: 'var(--brand-warm-white)' }}>
            One case file
          </div>
          <div className="text-[10px] mt-0.5" style={{ color: 'rgba(255,252,245,0.55)' }}>
            Seven specialists
          </div>
        </div>
      </div>
    </div>
  );
}
