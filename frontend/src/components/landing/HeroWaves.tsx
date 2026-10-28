import { useMemo } from 'react';
import { useReducedMotion } from '../../lib/motion';

// ---------------------------------------------------------------------------
// The seam between the ink hero and the warm-white body.
//
// This is the page's main ambient motion, so it has to actually read as
// water. Three things make that work:
//
//  1. Seamless looping. Each layer is a path 2880 units wide whose waveform
//     repeats on an exact divisor of 1440. The layer sits in a container
//     twice the viewport wide and drifts by -50%, which is exactly 1440
//     units, landing on an identical phase. Verified: periods of 720, 480
//     and 360 all divide 1440 evenly. A period like 640 would not, and the
//     loop would visibly jump every cycle.
//
//  2. Parallax. Three layers at different periods AND different speeds. A
//     single drifting layer just slides sideways; layers at different rates
//     read as depth.
//
//  3. Pace and opacity you can see. 14-24s per cycle on these wavelengths.
//     The previous version was three static paths at 0.07-0.35 opacity in a
//     120px strip, which is why it never looked like a wave: nothing moved,
//     and there was almost nothing to see.
//
// The front layer is opaque warm white and is what the body section sits
// flush against, so the light genuinely washes up into the dark field rather
// than being a decorative band floating between two blocks.
// ---------------------------------------------------------------------------

const TILE_WIDTH = 2880;
const HEIGHT = 220;

/**
 * Builds a filled wave path by sampling a sine, which guarantees the start
 * and end phases match when `period` divides the drift distance.
 */
function wavePath(period: number, amplitude: number, baseline: number): string {
  const step = 10;
  const yAt = (x: number) => baseline + amplitude * Math.sin((x / period) * Math.PI * 2);

  let d = `M 0 ${yAt(0).toFixed(2)}`;
  for (let x = step; x <= TILE_WIDTH; x += step) {
    d += ` L ${x} ${yAt(x).toFixed(2)}`;
  }
  // Close down the right edge, across the bottom, and back up the left.
  d += ` L ${TILE_WIDTH} ${HEIGHT} L 0 ${HEIGHT} Z`;
  return d;
}

interface WaveLayer {
  period: number;
  amplitude: number;
  baseline: number;
  duration: string;
  fill: string;
  opacity: number;
  swell?: boolean;
}

// Back to front. Baselines descend so each layer's crest stays visible above
// the one in front of it.
const LAYERS: WaveLayer[] = [
  { period: 720, amplitude: 24, baseline: 74, duration: '24s', fill: 'var(--brand-pale-yellow)', opacity: 0.3 },
  { period: 480, amplitude: 18, baseline: 108, duration: '18s', fill: 'var(--brand-sage-green)', opacity: 0.26, swell: true },
  { period: 360, amplitude: 13, baseline: 140, duration: '14s', fill: 'var(--brand-warm-white)', opacity: 1 },
];

export function HeroWaves() {
  const reducedMotion = useReducedMotion();

  // Paths depend only on constants, so build them once.
  const paths = useMemo(
    () => LAYERS.map((layer) => wavePath(layer.period, layer.amplitude, layer.baseline)),
    [],
  );

  return (
    <div
      className="relative w-full overflow-hidden pointer-events-none select-none"
      style={{ height: HEIGHT }}
      aria-hidden="true"
    >
      {LAYERS.map((layer, index) => (
        <div
          key={layer.period}
          // Vertical swell is a separate wrapper so it composes with the
          // horizontal drift instead of overwriting its transform.
          className={layer.swell && !reducedMotion ? 'absolute inset-0 wave-swell' : 'absolute inset-0'}
        >
          <div
            className="absolute inset-y-0 left-0 wave-layer"
            style={{
              // Twice the container width: drifting -50% of this element is
              // exactly one container width, i.e. 1440 viewBox units.
              width: '200%',
              animationDuration: layer.duration,
              animationPlayState: reducedMotion ? 'paused' : 'running',
            }}
          >
            <svg
              className="w-full h-full"
              viewBox={`0 0 ${TILE_WIDTH} ${HEIGHT}`}
              preserveAspectRatio="none"
              fill="none"
            >
              <path d={paths[index]} fill={layer.fill} opacity={layer.opacity} />
            </svg>
          </div>
        </div>
      ))}
    </div>
  );
}
