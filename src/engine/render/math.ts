import type { Easing, Keyframe } from '@/state/schema';
import type { Camera, SpotlightSettings, ZoomSegmentLike } from './types';
import { identityCamera } from './types';

export const EPSILON = 1e-6;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Interpolate a positive quantity (zoom scale) in log space. */
export function logLerp(a: number, b: number, t: number): number {
  const safeA = Math.max(a, EPSILON);
  const safeB = Math.max(b, EPSILON);
  return Math.exp(lerp(Math.log(safeA), Math.log(safeB), t));
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeInOut(t: number): number {
  const clamped = clamp(t, 0, 1);
  return clamped * clamped * (3 - 2 * clamped);
}

export function applyEasing(easing: Easing | undefined, t: number): number {
  return easing === 'easeInOut' ? easeInOut(t) : clamp(t, 0, 1);
}

/**
 * Sample a keyframe track. Values outside the track clamp to the first/last
 * keyframe. Each segment uses the easing of its left keyframe.
 */
export function evaluateKeyframes(
  keyframes: Keyframe[] | undefined,
  time: number,
  fallback: number,
  interpolation: 'linear' | 'log' = 'linear',
): number {
  if (!keyframes || keyframes.length === 0) return fallback;
  const first = keyframes[0];
  if (!first) return fallback;
  if (time <= first.time) return first.value;

  let previous = first;
  for (let index = 1; index < keyframes.length; index += 1) {
    const current = keyframes[index];
    if (!current) break;
    if (time <= current.time) {
      const span = current.time - previous.time;
      const raw = span <= EPSILON ? 1 : (time - previous.time) / span;
      const t = applyEasing(previous.easing, raw);
      return interpolation === 'log'
        ? logLerp(previous.value, current.value, t)
        : lerp(previous.value, current.value, t);
    }
    previous = current;
  }
  return previous.value;
}

export interface CameraKeyframes {
  scale?: Keyframe[];
  x?: Keyframe[];
  y?: Keyframe[];
}

/**
 * Write the camera state at `time` into `target`. Scale interpolates in log
 * space, centre linearly. Velocity is a deterministic finite difference from
 * `previousTime` (normally one frame earlier), never wall-clock based.
 */
export function writeCamera(
  target: Camera,
  keyframes: CameraKeyframes | undefined,
  time: number,
  width: number,
  height: number,
  previousTime?: number,
): Camera {
  const scale = keyframes?.scale
    ? Math.max(EPSILON, evaluateKeyframes(keyframes.scale, time, 1, 'log'))
    : 1;
  const centerX = keyframes?.x
    ? evaluateKeyframes(keyframes.x, time, width / 2, 'linear')
    : width / 2;
  const centerY = keyframes?.y
    ? evaluateKeyframes(keyframes.y, time, height / 2, 'linear')
    : height / 2;

  target.scale = scale;
  target.centerX = centerX;
  target.centerY = centerY;
  target.velocityX = 0;
  target.velocityY = 0;
  target.velocityScale = 0;

  if (previousTime !== undefined && previousTime < time) {
    const dt = time - previousTime;
    const previousScale = keyframes?.scale
      ? Math.max(EPSILON, evaluateKeyframes(keyframes.scale, previousTime, 1, 'log'))
      : 1;
    const previousX = keyframes?.x
      ? evaluateKeyframes(keyframes.x, previousTime, width / 2, 'linear')
      : width / 2;
    const previousY = keyframes?.y
      ? evaluateKeyframes(keyframes.y, previousTime, height / 2, 'linear')
      : height / 2;
    target.velocityX = (centerX - previousX) / dt;
    target.velocityY = (centerY - previousY) / dt;
    target.velocityScale = (Math.log(scale) - Math.log(previousScale)) / dt;
  }

  return target;
}

/** Convenience allocation-free alternative for tests and one-off sampling. */
export function cameraAt(
  keyframes: CameraKeyframes | undefined,
  time: number,
  width: number,
  height: number,
  previousTime?: number,
): Camera {
  return writeCamera(
    identityCamera(width / 2, height / 2),
    keyframes,
    time,
    width,
    height,
    previousTime,
  );
}

export interface ZoomState {
  scale: number;
  focusX: number;
  focusY: number;
  /** 0..1 zoom envelope; drives the spotlight intensity. */
  weight: number;
  spotlight: SpotlightSettings | null;
}

/**
 * Sample the strongest zoom segment at `time`. A segment ramps in before its
 * start and out after its end, so zoom and spotlight breathe instead of
 * popping. Scale interpolates in log space, focus linearly.
 */
export function writeZoomState(
  out: ZoomState,
  zooms: readonly ZoomSegmentLike[] | undefined,
  time: number,
  width: number,
  height: number,
): ZoomState {
  out.scale = 1;
  out.focusX = width / 2;
  out.focusY = height / 2;
  out.weight = 0;
  out.spotlight = null;
  if (!zooms || zooms.length === 0) return out;

  let best = 0;
  for (const segment of zooms) {
    if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) continue;
    const rampIn = Math.max(0, segment.rampIn ?? 0.35);
    const rampOut = Math.max(0, segment.rampOut ?? 0.45);
    const easing: Easing | undefined = segment.easing
      ? segment.easing
      : segment.ease === 'linear'
        ? 'linear'
        : 'easeInOut';
    let weight = 0;
    if (time >= segment.start && time <= segment.end) {
      // `start`/`end` are ramp boundaries: the camera is at 1× on both edges.
      const holdStart = segment.start + rampIn;
      const holdEnd = Math.max(holdStart, segment.end - rampOut);
      if (time < holdStart && rampIn > EPSILON) {
        weight = applyEasing(easing, (time - segment.start) / rampIn);
      } else if (time > holdEnd && rampOut > EPSILON) {
        weight = 1 - applyEasing(easing, (time - holdEnd) / rampOut);
      } else {
        weight = 1;
      }
    }
    weight = clamp(weight, 0, 1);
    if (weight <= best) continue;
    best = weight;
    const focusX = segment.focusX ?? (segment.focus ? segment.focus.x * width : width / 2);
    const focusY = segment.focusY ?? (segment.focus ? segment.focus.y * height : height / 2);
    out.weight = weight;
    out.scale = logLerp(1, Math.max(EPSILON, segment.scale), weight);
    out.focusX = lerp(width / 2, focusX, weight);
    out.focusY = lerp(height / 2, focusY, weight);
    out.spotlight = segment.spotlight ?? null;
  }
  return out;
}

/** Camera from zoom segments, with deterministic velocity for motion blur. */
export function writeZoomCamera(
  target: Camera,
  current: ZoomState,
  previous: ZoomState,
  zooms: readonly ZoomSegmentLike[] | undefined,
  time: number,
  width: number,
  height: number,
  previousTime?: number,
): ZoomState {
  writeZoomState(current, zooms, time, width, height);
  target.scale = Math.max(EPSILON, current.scale);
  target.centerX = current.focusX;
  target.centerY = current.focusY;
  target.velocityX = 0;
  target.velocityY = 0;
  target.velocityScale = 0;
  if (previousTime !== undefined && previousTime < time) {
    const dt = time - previousTime;
    writeZoomState(previous, zooms, previousTime, width, height);
    target.velocityX = (current.focusX - previous.focusX) / dt;
    target.velocityY = (current.focusY - previous.focusY) / dt;
    target.velocityScale =
      (Math.log(Math.max(EPSILON, current.scale)) - Math.log(Math.max(EPSILON, previous.scale))) /
      dt;
  }
  return current;
}

export interface MotionBlurSample {
  /** UV offset of the blur tail at half a frame. */
  u: number;
  v: number;
  /** 0..1 gate after the pixel threshold. */
  strength: number;
}

/** Allocation-free form used by the render loop. */
export function writeMotionBlurSample(
  out: MotionBlurSample,
  camera: Camera,
  frameSeconds: number,
  projectToPixelsX: number,
  projectToPixelsY: number,
  outputWidth: number,
  outputHeight: number,
  gain = 1,
): MotionBlurSample {
  const dx = -camera.velocityX * camera.scale * frameSeconds * projectToPixelsX;
  const dy = -camera.velocityY * camera.scale * frameSeconds * projectToPixelsY;
  const pixels = Math.hypot(dx, dy);
  const threshold = 0.5;
  const strength = clamp((pixels - threshold) / 10, 0, 1) * clamp(gain, 0, 1);
  if (strength <= 0 || pixels <= EPSILON) {
    out.u = 0;
    out.v = 0;
    out.strength = 0;
    return out;
  }
  const limit = 16 / pixels;
  const scale = Math.min(1, limit) * strength;
  out.u = (dx / Math.max(outputWidth, 1)) * scale;
  out.v = (dy / Math.max(outputHeight, 1)) * scale;
  out.strength = strength;
  return out;
}

/**
 * Directional blur for a moving camera, expressed in normalized UV. The gate
 * keeps still frames perfectly sharp; gain lets a clip dial the effect down.
 */
export function motionBlurSample(
  camera: Camera,
  frameSeconds: number,
  projectToPixelsX: number,
  projectToPixelsY: number,
  outputWidth: number,
  outputHeight: number,
  gain = 1,
): MotionBlurSample {
  return writeMotionBlurSample(
    { u: 0, v: 0, strength: 0 },
    camera,
    frameSeconds,
    projectToPixelsX,
    projectToPixelsY,
    outputWidth,
    outputHeight,
    gain,
  );
}
