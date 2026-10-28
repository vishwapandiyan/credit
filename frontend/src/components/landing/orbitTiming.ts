// Re-exported from the shared motion module so the landing page and the
// officer desk cannot drift apart on how reduced-motion is detected.
export { useReducedMotion } from '../../lib/motion';

export const ROTATION_PERIOD_SECONDS = 28; // faster rotation for a more dynamic feel
export const AUTO_ADVANCE_MS = 5000; // slightly faster card advance to match orbit pace
