import type { MaskKeyframe, MaskShape, MaskStyle } from '@/state/schema';

/** Default morph length between two camera shapes, in seconds. */
export const DEFAULT_MASK_TRANSITION = 0.4;
export const MIN_MASK_TRANSITION = 0.1;
export const MAX_MASK_TRANSITION = 2;
/** Two keyframes closer than this are treated as the same edit. */
const SAME_TIME = 0.02;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Keyframes in playback order. Never returns the live array. */
export function maskTransitions(mask: MaskStyle | undefined): MaskKeyframe[] {
  return [...(mask?.keyframes ?? [])].sort((a, b) => a.time - b.time);
}

/**
 * The shape visible at a timeline time. Mirrors the renderer: the base shape
 * holds until the first keyframe, then each keyframe targets a new shape.
 */
export function maskShapeAt(mask: MaskStyle | undefined, time: number): MaskShape {
  if (!mask) return 'rounded';
  let shape = mask.shape;
  for (const frame of maskTransitions(mask)) {
    if (time < frame.time) return shape;
    shape = frame.shape;
  }
  return shape;
}

/** Add (or replace) a morph at `time`. The base shape is left untouched. */
export function addMaskTransition(
  mask: MaskStyle | undefined,
  time: number,
  shape: MaskShape,
  duration = DEFAULT_MASK_TRANSITION,
): MaskStyle {
  const at = Math.max(0, Math.round(finite(time, 0) * 100) / 100);
  const span = clamp(
    finite(duration, DEFAULT_MASK_TRANSITION),
    MIN_MASK_TRANSITION,
    MAX_MASK_TRANSITION,
  );
  const frames = maskTransitions(mask).filter((frame) => Math.abs(frame.time - at) > SAME_TIME);
  const next: MaskKeyframe = { time: at, shape, duration: span, easing: 'easeInOut' };
  return {
    ...(mask ?? { shape }),
    shape: mask?.shape ?? shape,
    keyframes: [...frames, next].sort((a, b) => a.time - b.time),
  };
}

/**
 * Pick a shape. With animation off the shape becomes the base (and keyframes are
 * dropped); with animation on it becomes a morph at the playhead.
 */
export function withMaskShape(
  mask: MaskStyle | undefined,
  shape: MaskShape,
  time: number,
  animate: boolean,
  duration = DEFAULT_MASK_TRANSITION,
): MaskStyle {
  if (!animate) {
    const base: MaskStyle = { ...(mask ?? { shape }) };
    delete base.keyframes;
    return { ...base, shape };
  }
  return addMaskTransition(mask, time, shape, duration);
}

/** Apply one morph length to every transition on the layer. */
export function setMaskTransitionDuration(
  mask: MaskStyle | undefined,
  duration: number,
): MaskStyle {
  const span = clamp(
    finite(duration, DEFAULT_MASK_TRANSITION),
    MIN_MASK_TRANSITION,
    MAX_MASK_TRANSITION,
  );
  return {
    ...(mask ?? { shape: 'rounded' }),
    keyframes: maskTransitions(mask).map((frame) => ({ ...frame, duration: span })),
  };
}

/** Duration shown in the UI: the last morph, or the default. */
export function maskTransitionDuration(mask: MaskStyle | undefined): number {
  const last = maskTransitions(mask).at(-1);
  return last?.duration ?? DEFAULT_MASK_TRANSITION;
}

/** Delete the morph at `time`, keeping the other transitions. */
export function removeMaskTransition(mask: MaskStyle | undefined, time: number): MaskStyle {
  const keyframes = maskTransitions(mask).filter(
    (frame) => Math.abs(frame.time - time) > SAME_TIME,
  );
  if (keyframes.length === 0) {
    const base: MaskStyle = { ...(mask ?? { shape: 'rounded' }) };
    delete base.keyframes;
    return base;
  }
  return { ...(mask ?? { shape: 'rounded' }), keyframes };
}

/** Turn animation off, freezing the shape currently on screen. */
export function clearMaskTransitions(mask: MaskStyle | undefined, time: number): MaskStyle {
  const base: MaskStyle = { ...(mask ?? { shape: 'rounded' }) };
  delete base.keyframes;
  return { ...base, shape: maskShapeAt(mask, time) };
}
