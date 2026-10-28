import { useEffect, useRef, useState } from 'react';

// ---------------------------------------------------------------------------
// Motion primitives for the underwriting desk.
//
// Design position: this is an internal credit desk, not a marketing surface.
// Officers read figures all day and are accountable for the decision at the
// end, so motion here exists only to answer "what changed, and why" — it
// clarifies change, hierarchy and causality rather than decorating. Entrance
// animations on every section and hover-lift on every card are deliberately
// absent: they add latency to a workflow and signal nothing.
//
// Research backing this stance (content rephrased for compliance with
// licensing restrictions):
//   * Motion in a financial dashboard should clarify change, hierarchy or
//     causality rather than exist as decoration — it can show that a balance
//     updated, or connect an action to its financial result.
//     https://www.theuxda.com/blog/collection-of-the-most-interesting-financial-ux-designs
//   * Trust is established through behaviour, not visuals alone: performance,
//     motion and feedback carry as much weight as aesthetics.
//     https://gapsystudio.com/blog/financial-app-design/
//   * Irreversible, money-moving actions warrant explicit confirmation and
//     clearly stated consequences.
//     https://www.ramotion.com/blog/fintech-dashboard-design-examples/
// ---------------------------------------------------------------------------

/** Durations in ms. Kept short — this is a working tool, not a showcase. */
export const DURATION = {
  /** State feedback: a value committed, a row settled. */
  commit: 420,
  /** A figure rolling to a new value. */
  figure: 480,
  /** Stage hand-off in the pipeline. */
  handoff: 560,
} as const;

/** Standard ease-out. Motion decelerates into its resting state. */
export const EASE_OUT = (t: number): number => 1 - Math.pow(1 - t, 3);

/**
 * Honours the OS "reduce motion" setting. Reads matchMedia during the initial
 * render so the first paint is already correct, then only subscribes to later
 * changes — calling setState from an effect purely to seed initial state
 * causes an avoidable second render.
 */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return false;
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const query = window.matchMedia('(prefers-reduced-motion: reduce)');
    const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);

  return reduced;
}

/**
 * A monotonic elapsed-seconds clock, anchored to a wall-clock timestamp.
 *
 * Every frame recomputes `(now - anchor)` rather than accumulating `+= step`.
 * Accumulating is what broke the previous implementation: setInterval is not
 * precise, browsers throttle timers in background tabs (to >=1s, and far more
 * when hidden), and repeatedly adding 0.1 compounds both the throttle
 * undercount and binary floating-point error. Recomputing from an anchor is
 * immune to all three and stays correct across tab backgrounding.
 *
 * @param startedAt epoch ms the run began, or null when nothing is running.
 * @param running   whether to keep ticking.
 */
export function useElapsedSeconds(startedAt: number | null, running: boolean): number {
  // State holds the moment of the latest tick, not the elapsed value. The
  // elapsed figure is then derived during render, so there is no setState in
  // the effect body and no second render just to seed the initial value.
  // Freezing `now` when the run stops is deliberate: the clock should settle
  // on the final duration rather than keep climbing after work has finished.
  const [now, setNow] = useState(() => Date.now());
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (startedAt === null || !running) return;

    let lastTenth = -1;
    const tick = () => {
      const stamp = Date.now();
      // Re-render only when the displayed tenth-of-a-second changes, rather
      // than on all ~60 frames a second.
      const tenth = Math.floor((stamp - startedAt) / 100);
      if (tenth !== lastTenth) {
        lastTenth = tenth;
        setNow(stamp);
      }
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);

    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [startedAt, running]);

  if (startedAt === null) return 0;
  return Math.max(0, (now - startedAt) / 1000);
}

/**
 * Eases a number toward `target` whenever `target` changes — but never on
 * first mount, so opening a page does not animate every figure on screen
 * (that reads as decoration and delays comprehension). Only a genuine change
 * to an already-visible number is worth showing.
 */
export function useFigureTransition(target: number, enabled = true): number {
  const [display, setDisplay] = useState(target);
  const fromRef = useRef(target);
  const frameRef = useRef<number | null>(null);
  const mountedRef = useRef(false);

  useEffect(() => {
    // Keep the start point current even when not animating, so a later
    // enabled transition eases from the value actually on screen.
    if (!enabled || !Number.isFinite(target)) {
      fromRef.current = target;
      return;
    }

    // First mount adopts the value with no motion. No setState needed: the
    // initial state already is `target`.
    if (!mountedRef.current) {
      mountedRef.current = true;
      fromRef.current = target;
      return;
    }

    const from = fromRef.current;
    const delta = target - from;
    if (delta === 0) return;

    const started = performance.now();
    // setDisplay is called from the animation callback, never synchronously
    // in the effect body.
    const run = (frameTime: number) => {
      const progress = Math.min(1, (frameTime - started) / DURATION.figure);
      setDisplay(progress === 1 ? target : from + delta * EASE_OUT(progress));
      if (progress < 1) {
        frameRef.current = requestAnimationFrame(run);
      } else {
        fromRef.current = target;
        frameRef.current = null;
      }
    };
    frameRef.current = requestAnimationFrame(run);

    return () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      // Land on the target so an interrupted transition never strands the
      // display on a meaningless intermediate number.
      fromRef.current = target;
    };
  }, [target, enabled]);

  // With transitions off, or a non-finite input, show the truth immediately.
  if (!enabled || !Number.isFinite(target)) return target;
  return display;
}

/**
 * Formats elapsed seconds for a running clock. Minutes appear only once they
 * matter, so a short run reads "8.4s" rather than "0:08.4".
 */
export function formatElapsed(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0.0s';
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const mins = Math.floor(seconds / 60);
  const rest = seconds - mins * 60;
  return `${mins}:${rest.toFixed(1).padStart(4, '0')}`;
}
