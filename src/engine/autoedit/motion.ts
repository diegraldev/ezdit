/**
 * Small, allocation-free motion helpers shared by the camera, cursor and reframe planners.
 * Springs are integrated offline with a fixed sub-step, so the result is a pure function of
 * the input timeline: preview and export always agree.
 */

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

export interface SpringState {
  value: number;
  velocity: number;
}

/** Best-of-breed defaults from Cap's zoom spring (90% in ~317 ms, almost no overshoot). */
export const CAMERA_SPRING: SpringConfig = { stiffness: 205, damping: 33.3, mass: 1.5 };

/** Softer spring for a lazy camera pan. */
export const PAN_SPRING: SpringConfig = { stiffness: 130, damping: 26, mass: 1 };

/** Critically damped spring used by reframing. */
export const REFRAME_SPRING: SpringConfig = { stiffness: 120, damping: 22, mass: 1 };

export function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

/** Hermite smoothstep on 0..1. */
export function smoothstep(t: number): number {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

/** Smoothstep derivative, useful for speed ramps. */
export function smoothstepSlope(t: number): number {
  const x = clamp01(t);
  return 6 * x * (1 - x);
}

export function springState(value = 0): SpringState {
  return { value, velocity: 0 };
}

/**
 * Advance a mass–spring–damper one frame. Mutates `state`; velocity carries across retargets,
 * which is what makes re-aims feel continuous instead of restarted.
 */
export function springStep(
  state: SpringState,
  target: number,
  dt: number,
  config: SpringConfig,
): void {
  if (!Number.isFinite(dt) || dt <= 0 || !Number.isFinite(target)) return;
  const stiffness = Math.max(0, config.stiffness);
  const damping = Math.max(0, config.damping);
  const mass = Math.max(1e-4, config.mass);
  // Semi-implicit Euler is stable below ~2/omega; 1/480 s keeps even stiff springs calm.
  const steps = clamp(Math.ceil(dt * 480), 1, 64);
  const h = dt / steps;
  for (let step = 0; step < steps; step += 1) {
    const acceleration = (stiffness * (target - state.value) - damping * state.velocity) / mass;
    state.velocity += acceleration * h;
    state.value += state.velocity * h;
  }
}

/** Closed-form critically damped response, handy when a settled-by-construction ramp is enough. */
export function criticallyDamped(target: number, from: number, omega: number, t: number): number {
  if (t <= 0) return from;
  const x = omega * t;
  return target - (target - from) * (1 + x) * Math.exp(-x);
}

/** Log-space interpolation for zoom, so 1.25→1.8 feels as even as 1→1.25. */
export function logLerp(from: number, to: number, t: number): number {
  if (from <= 0 || to <= 0) return lerp(from, to, t);
  return Math.exp(lerp(Math.log(from), Math.log(to), t));
}

/** Stable binary search: last index whose key is <= value, or -1. */
export function lastIndexAtOrBefore<Item>(
  items: readonly Item[],
  value: number,
  key: (item: Item) => number,
): number {
  let low = 0;
  let high = items.length - 1;
  let found = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    const item = items[middle];
    if (!item) break;
    if (key(item) <= value) {
      found = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  return found;
}
