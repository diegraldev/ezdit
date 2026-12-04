/**
 * Cursor path: offline, deterministic spring smoothing over pointer telemetry.
 *
 * The path is stored as uniform typed arrays (240 Hz by default) so sampling any frame is a
 * binary search plus a lerp, and preview/export share exactly the same values. Smoothing never
 * crosses a hidden gap, matching the "maximal visible runs" rule from the references.
 */

import type { CursorShape, MouseButton, TelemetryEvent, TelemetryTrack } from '../telemetry/types';
import { clamp01, lastIndexAtOrBefore, lerp, springState, springStep } from './motion';
import type { ClickEffect, CursorBlur, CursorSample } from './types';

export interface CursorOptions {
  /** 0 = raw interpolation, 1 = heavy smoothing. Default 0.3 (~95 ms lag). */
  smoothing?: number;
  /** Size of the gap that ends a visible run, in seconds. */
  runGap?: number;
  /** Hide the cursor after this many seconds without pointer input. */
  idleHide?: number;
  /** Sampling rate for the stored path. */
  sampleRate?: number;
}

export interface CursorPath {
  /** First stored second. */
  start: number;
  /** Stored frames per second. */
  rate: number;
  count: number;
  x: Float32Array;
  y: Float32Array;
  vx: Float32Array;
  vy: Float32Array;
  visible: Uint8Array;
  width: number;
  height: number;
  /** Last pointer event time, so sampling past the stored range can still fade the cursor. */
  lastInput: number;
  idleHide: number;
  shapes: ShapeSample[];
}

export interface ShapeSample {
  t: number;
  shape: CursorShape;
}

interface RawPoint2D {
  t: number;
  x: number;
  y: number;
}

const EMPTY_PATH: CursorPath = {
  start: 0,
  rate: 240,
  count: 0,
  x: new Float32Array(0),
  y: new Float32Array(0),
  vx: new Float32Array(0),
  vy: new Float32Array(0),
  visible: new Uint8Array(0),
  width: 0,
  height: 0,
  lastInput: 0,
  idleHide: 1.5,
  shapes: [],
};

function isPointerEvent(
  event: TelemetryEvent,
): event is Extract<TelemetryEvent, { kind: 'move' | 'down' | 'up' | 'wheel' }> {
  return (
    event.kind === 'move' || event.kind === 'down' || event.kind === 'up' || event.kind === 'wheel'
  );
}

function collectPoints(track: TelemetryTrack): RawPoint2D[] {
  const points: RawPoint2D[] = [];
  for (const event of track.events) {
    if (!isPointerEvent(event)) continue;
    if (!Number.isFinite(event.t) || !Number.isFinite(event.x) || !Number.isFinite(event.y)) {
      continue;
    }
    points.push({ t: event.t, x: event.x, y: event.y });
  }
  points.sort((a, b) => a.t - b.t);
  // Coalesced events can share a timestamp; the last one wins.
  const unique: RawPoint2D[] = [];
  for (const point of points) {
    const last = unique.at(-1);
    if (last && point.t === last.t) {
      unique[unique.length - 1] = point;
    } else {
      unique.push(point);
    }
  }
  return unique;
}

function collectShapes(track: TelemetryTrack): ShapeSample[] {
  const shapes: ShapeSample[] = [];
  for (const event of track.events) {
    if (event.kind !== 'cursor' || !Number.isFinite(event.t)) continue;
    const last = shapes.at(-1);
    if (last && event.t <= last.t) {
      shapes[shapes.length - 1] = { t: event.t, shape: event.shape };
    } else {
      shapes.push({ t: event.t, shape: event.shape });
    }
  }
  return shapes;
}

export function cursorShapeAt(shapes: readonly ShapeSample[], t: number): CursorShape {
  const index = lastIndexAtOrBefore(shapes, t, (sample) => sample.t);
  return shapes[index]?.shape ?? 'arrow';
}

/**
 * Build the smoothed cursor path. Empty input yields an empty path; `sampleCursor` still
 * returns a sane, hidden sample.
 */
export function buildCursorPath(track: TelemetryTrack, options: CursorOptions = {}): CursorPath {
  const smoothing = clamp01(options.smoothing ?? 0.3);
  const runGap = Math.max(0.1, options.runGap ?? options.idleHide ?? 1.5);
  const idleHide = Math.max(0.1, options.idleHide ?? 1.5);
  const rate = Math.max(30, options.sampleRate ?? 240);
  const points = collectPoints(track);
  if (points.length === 0) {
    return {
      ...EMPTY_PATH,
      rate,
      width: track.width,
      height: track.height,
      idleHide,
      shapes: collectShapes(track),
    };
  }

  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return EMPTY_PATH;

  const start = first.t;
  // Keep simulating for one idle window after the last event so the spring settles and the
  // cursor can fade instead of freezing mid-motion.
  const end = Math.max(first.t, last.t) + idleHide;
  const count = Math.max(1, Math.floor((end - start) * rate) + 1);
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const vx = new Float32Array(count);
  const vy = new Float32Array(count);
  const visible = new Uint8Array(count);

  const springX = springState(first.x);
  const springY = springState(first.y);
  const config = {
    stiffness: lerp(760, 340, smoothing),
    damping: lerp(34, 58, smoothing),
    mass: lerp(0.55, 1, smoothing),
  };
  const dt = 1 / rate;

  let index = 0;
  for (let frame = 0; frame < count; frame += 1) {
    const t = start + frame * dt;
    while (index + 1 < points.length) {
      const next = points[index + 1];
      if (!next || next.t > t) break;
      const previous = points[index];
      index += 1;
      // Never spring across a hidden gap: snap to the first point of the new run.
      if (previous && next.t - previous.t > runGap) {
        springX.value = next.x;
        springX.velocity = 0;
        springY.value = next.y;
        springY.velocity = 0;
      }
    }

    const current = points[index];
    const next = points[index + 1];
    let targetX = current?.x ?? first.x;
    let targetY = current?.y ?? first.y;
    if (current && next && next.t > t && next.t - current.t <= runGap) {
      const span = next.t - current.t;
      const alpha = span > 0 ? clamp01((t - current.t) / span) : 0;
      targetX = lerp(current.x, next.x, alpha);
      targetY = lerp(current.y, next.y, alpha);
    }

    springStep(springX, targetX, dt, config);
    springStep(springY, targetY, dt, config);

    x[frame] = springX.value;
    y[frame] = springY.value;
    vx[frame] = springX.velocity;
    vy[frame] = springY.velocity;
    const lastInput = current?.t ?? start;
    visible[frame] = t - lastInput <= idleHide ? 1 : 0;
  }

  return {
    start,
    rate,
    count,
    x,
    y,
    vx,
    vy,
    visible,
    width: track.width,
    height: track.height,
    lastInput: last.t,
    idleHide,
    shapes: collectShapes(track),
  };
}

function hiddenSample(shape: CursorShape): CursorSample {
  return { x: 0, y: 0, vx: 0, vy: 0, speed: 0, visible: false, shape };
}

/** Sample the path at any source time. Pass `out` to avoid allocating in a render loop. */
export function sampleCursor(path: CursorPath, t: number, out?: CursorSample): CursorSample {
  const shape = cursorShapeAt(path.shapes, t);
  const sample = out ?? hiddenSample(shape);
  sample.shape = shape;
  if (path.count === 0) {
    sample.x = 0;
    sample.y = 0;
    sample.vx = 0;
    sample.vy = 0;
    sample.speed = 0;
    sample.visible = false;
    return sample;
  }

  const raw = (t - path.start) * path.rate;
  if (raw <= 0) {
    sample.x = path.x[0] ?? 0;
    sample.y = path.y[0] ?? 0;
    sample.vx = 0;
    sample.vy = 0;
    sample.speed = 0;
    sample.visible = t >= path.start && path.visible[0] === 1;
    return sample;
  }
  if (raw >= path.count - 1) {
    const lastIndex = path.count - 1;
    sample.x = path.x[lastIndex] ?? 0;
    sample.y = path.y[lastIndex] ?? 0;
    sample.vx = 0;
    sample.vy = 0;
    sample.speed = 0;
    sample.visible = t - path.lastInput <= path.idleHide;
    return sample;
  }

  const index = Math.floor(raw);
  const alpha = raw - index;
  const nextIndex = index + 1;
  sample.x = lerp(path.x[index] ?? 0, path.x[nextIndex] ?? 0, alpha);
  sample.y = lerp(path.y[index] ?? 0, path.y[nextIndex] ?? 0, alpha);
  sample.vx = lerp(path.vx[index] ?? 0, path.vx[nextIndex] ?? 0, alpha);
  sample.vy = lerp(path.vy[index] ?? 0, path.vy[nextIndex] ?? 0, alpha);
  sample.speed = Math.hypot(sample.vx, sample.vy);
  sample.visible = path.visible[index] === 1;
  return sample;
}

interface PendingPress {
  t: number;
  x: number;
  y: number;
}

export interface ClickEffectOptions {
  squashDuration?: number;
  ringDuration?: number;
  squash?: number;
}

/**
 * Click ripple/squash events. Every press produces an effect; a matching release is attached
 * when it exists. Times are source seconds, positions the raw (unsmoothed) click point.
 */
export function buildClickEffects(
  track: TelemetryTrack,
  options: ClickEffectOptions = {},
): ClickEffect[] {
  const squashDuration = Math.max(0.02, options.squashDuration ?? 0.18);
  const ringDuration = Math.max(squashDuration, options.ringDuration ?? 0.35);
  const squash = clamp01(options.squash ?? 1);
  const pending = new Map<MouseButton, PendingPress>();
  const effects: ClickEffect[] = [];

  for (const event of track.events) {
    if (event.kind === 'down') {
      pending.set(event.button, { t: event.t, x: event.x, y: event.y });
    } else if (event.kind === 'up') {
      const press = pending.get(event.button);
      if (!press) continue;
      pending.delete(event.button);
      effects.push({
        t: press.t,
        x: press.x,
        y: press.y,
        button: event.button,
        squash,
        squashDuration,
        ringDuration,
        releaseT: event.t,
      });
    }
  }
  // A press without a release (cursor hid mid-drag) still gets its press effect.
  for (const [button, press] of pending) {
    effects.push({
      t: press.t,
      x: press.x,
      y: press.y,
      button,
      squash,
      squashDuration,
      ringDuration,
    });
  }
  effects.sort((a, b) => a.t - b.t);
  return effects;
}

export interface CursorBlurOptions {
  /** Speed below this (in source pixels per second) stays sharp. */
  threshold?: number;
  /** Shutter exposure in seconds; 180° at 60 fps ≈ 0.008. */
  exposure?: number;
  taps?: number;
}

/**
 * Velocity-gated directional blur for the cursor sprite. Returns normalized length + angle;
 * a caller that samples every frame should pass a reused `out` and `sample` so the call does not
 * allocate inside the render loop.
 */
export function cursorMotionBlur(
  path: CursorPath,
  t: number,
  options: CursorBlurOptions = {},
  out?: CursorBlur,
  sample?: CursorSample,
): CursorBlur {
  const cursor = sample ?? sampleCursor(path, t);
  const width = path.width > 0 ? path.width : 1920;
  const height = path.height > 0 ? path.height : 1080;
  const pixelSpeed = Math.hypot(cursor.vx * width, cursor.vy * height);
  const threshold = Math.max(1, options.threshold ?? 800);
  const exposure = Math.max(0, options.exposure ?? 0.008);
  const strength = clamp01((pixelSpeed - threshold) / (threshold * 2));
  const blur = out ?? { active: false, angle: 0, length: 0, strength: 0, taps: 4 };
  blur.active = strength > 0 && cursor.visible;
  blur.angle = Math.atan2(cursor.vy * height, cursor.vx * width);
  blur.length = cursor.speed * exposure;
  blur.strength = strength;
  blur.taps = options.taps ?? 4;
  return blur;
}

export interface CursorAppearance {
  /** Multiplier of the base sprite size (3.6× ≈ 98 px arrow at 1080p). */
  size: number;
  /** Hotspot as a fraction of the sprite size. */
  hotspotX: number;
  hotspotY: number;
}

/** Sprite metrics per semantic cursor shape. Hotspots match the procedural sprites. */
export const CURSOR_APPEARANCE: Record<CursorShape, CursorAppearance> = {
  arrow: { size: 3.6, hotspotX: 0.1, hotspotY: 0.06 },
  pointer: { size: 3.4, hotspotX: 0.1, hotspotY: 0.06 },
  text: { size: 3, hotspotX: 0.5, hotspotY: 0.5 },
  grab: { size: 3.2, hotspotX: 0.5, hotspotY: 0.5 },
  grabbing: { size: 3.2, hotspotX: 0.5, hotspotY: 0.5 },
  crosshair: { size: 3, hotspotX: 0.5, hotspotY: 0.5 },
  other: { size: 3.2, hotspotX: 0.5, hotspotY: 0.5 },
};

export const CURSOR_CSS: Record<CursorShape, string> = {
  arrow: 'default',
  pointer: 'pointer',
  text: 'text',
  grab: 'grab',
  grabbing: 'grabbing',
  crosshair: 'crosshair',
  other: 'default',
};

export function cursorAppearance(shape: CursorShape, scale = 1): CursorAppearance {
  const base = CURSOR_APPEARANCE[shape] ?? CURSOR_APPEARANCE.arrow;
  const factor = Math.max(0.05, scale);
  return {
    size: base.size * factor,
    hotspotX: base.hotspotX,
    hotspotY: base.hotspotY,
  };
}

/** Allocation-free size lookup for the per-frame overlay sampler. */
export function cursorAppearanceSize(shape: CursorShape, scale = 1): number {
  const base = CURSOR_APPEARANCE[shape] ?? CURSOR_APPEARANCE.arrow;
  return base.size * Math.max(0.05, scale);
}
