/**
 * Shared motion vocabulary for TypeScript callers (springs, JS timers, Web Animations).
 * CSS mirrors these values in `src/app/styles.css`; keep the two in sync.
 */

export const durations = {
  instant: 0,
  micro: 90,
  fast: 140,
  base: 180,
  slow: 240,
  panel: 320,
} as const;

export const easings = {
  out: 'cubic-bezier(0.22, 1, 0.36, 1)',
  in: 'cubic-bezier(0.4, 0, 1, 1)',
  inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
} as const;

/** Critically damped: settles without overshoot. */
export const springs = {
  panel: { stiffness: 420, damping: 38, mass: 0.9 },
  soft: { stiffness: 260, damping: 30, mass: 1 },
} as const;

export type MotionDuration = keyof typeof durations;
export type MotionEasing = keyof typeof easings;

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}
