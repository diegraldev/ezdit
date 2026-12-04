import type { BlurBlock } from '@/state/schema';

/** Upper bound on blur passes per rendered frame; excess blocks are skipped. */
export const MAX_BLUR_BLOCKS = 8;
export const DEFAULT_BLUR_FEATHER = 0.08;
export const DEFAULT_BLUR_RADIUS = 0.22;
export const DEFAULT_BLUR_FADE = 0.15;
export const MIN_BLUR_SIZE = 0.005;
export const MAX_BLUR_SIZE = 2;

export interface Point {
  x: number;
  y: number;
}

export interface BlurContext {
  /** Project canvas width in pixels. */
  width: number;
  /** Project canvas height in pixels. */
  height: number;
  /** Smoothed pointer in normalized canvas coordinates (0..1). */
  cursor?: Point | null;
  /** Active zoom focus in normalized canvas coordinates (0..1). */
  zoomFocus?: Point | null;
}

export interface BlurSample {
  active: boolean;
  /** Fade envelope, 0..1. */
  opacity: number;
  /** Project pixels. */
  centerX: number;
  centerY: number;
  /** Half extents in project pixels, before rotation. */
  halfWidth: number;
  halfHeight: number;
  /** Radians. */
  rotation: number;
  /** Corner radius in project pixels. */
  radius: number;
  /** Edge softness in project pixels. */
  feather: number;
  /** 0..1. */
  strength: number;
}

export interface BlurBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

function finite(value: number | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge0 === edge1) return value < edge0 ? 0 : 1;
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/** Create a fully populated block; unknown/NaN fields fall back to defaults. */
export function createBlurBlock(overrides: Partial<BlurBlock> = {}): BlurBlock {
  const id = overrides.id && overrides.id.length > 0 ? overrides.id : crypto.randomUUID();
  const follow =
    overrides.follow === 'cursor' || overrides.follow === 'zoom' ? overrides.follow : 'fixed';
  return {
    id,
    start: Math.max(0, finite(overrides.start, 0)),
    duration: Math.max(0.1, finite(overrides.duration, 3)),
    x: clamp(finite(overrides.x, 0.5), 0, 1),
    y: clamp(finite(overrides.y, 0.5), 0, 1),
    width: clamp(finite(overrides.width, 0.28), MIN_BLUR_SIZE, MAX_BLUR_SIZE),
    height: clamp(finite(overrides.height, 0.22), MIN_BLUR_SIZE, MAX_BLUR_SIZE),
    rotation: finite(overrides.rotation, 0),
    strength: clamp(finite(overrides.strength, 0.85), 0, 1),
    feather: clamp(finite(overrides.feather, DEFAULT_BLUR_FEATHER), 0, 0.5),
    radius: clamp(finite(overrides.radius, DEFAULT_BLUR_RADIUS), 0, 0.5),
    follow,
    fade: clamp(finite(overrides.fade, DEFAULT_BLUR_FADE), 0, 1),
  };
}

/** Clamp every field of an existing block without changing its identity. */
export function normalizeBlurBlock(block: BlurBlock): BlurBlock {
  return createBlurBlock(block);
}

/**
 * Fade envelope of a block. The block is active in `[start, start + duration)`
 * and eases in/out over `fade` seconds so a moving block never pops.
 */
export function blurWeightAt(block: BlurBlock, time: number): number {
  if (!Number.isFinite(time)) return 0;
  const start = Math.max(0, finite(block.start, 0));
  const duration = Math.max(0, finite(block.duration, 0));
  const end = start + duration;
  if (duration <= 0 || time < start || time >= end) return 0;

  const fade = clamp(finite(block.fade, DEFAULT_BLUR_FADE), 0, duration / 2);
  if (fade <= 1e-4) return 1;
  const fadeIn = smoothstep(start, start + fade, time);
  const fadeOut = 1 - smoothstep(end - fade, end, time);
  return clamp(Math.min(fadeIn, fadeOut), 0, 1);
}

/**
 * Centre in normalized canvas coordinates. Fixed blocks keep their authored
 * anchor; `zoom` tracks the camera focus and `cursor` the smoothed pointer.
 * Missing follow data falls back to the anchor instead of jumping to centre.
 */
export function resolveBlurFollow(block: BlurBlock, context: BlurContext): Point {
  const anchorX = clamp(finite(block.x, 0.5), 0, 1);
  const anchorY = clamp(finite(block.y, 0.5), 0, 1);
  if (block.follow === 'zoom') {
    const focus = context.zoomFocus;
    if (focus && Number.isFinite(focus.x) && Number.isFinite(focus.y)) {
      return { x: focus.x, y: focus.y };
    }
  } else if (block.follow === 'cursor') {
    const cursor = context.cursor;
    if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
      return { x: cursor.x, y: cursor.y };
    }
  }
  return { x: anchorX, y: anchorY };
}

/**
 * Resolve one block at `time` into project-space geometry. Allocation-free:
 * callers reuse `out` in the render loop.
 */
export function writeBlurSample(
  out: BlurSample,
  block: BlurBlock,
  time: number,
  context: BlurContext,
): BlurSample {
  out.active = false;
  out.opacity = 0;
  out.centerX = 0;
  out.centerY = 0;
  out.halfWidth = 0;
  out.halfHeight = 0;
  out.rotation = 0;
  out.radius = 0;
  out.feather = 0;
  out.strength = 0;

  const opacity = blurWeightAt(block, time);
  const strength = clamp(finite(block.strength, 0), 0, 1);
  if (opacity <= 1e-4 || strength <= 1e-4) return out;

  const canvasWidth = Math.max(1, finite(context.width, 1920));
  const canvasHeight = Math.max(1, finite(context.height, 1080));
  const width = clamp(finite(block.width, 0.28), MIN_BLUR_SIZE, MAX_BLUR_SIZE) * canvasWidth;
  const height = clamp(finite(block.height, 0.22), MIN_BLUR_SIZE, MAX_BLUR_SIZE) * canvasHeight;
  if (width < 1 || height < 1) return out;

  // Inlined follow resolution keeps the render loop allocation-free.
  let followX = clamp(finite(block.x, 0.5), 0, 1);
  let followY = clamp(finite(block.y, 0.5), 0, 1);
  if (block.follow === 'zoom') {
    const focus = context.zoomFocus;
    if (focus && Number.isFinite(focus.x) && Number.isFinite(focus.y)) {
      followX = focus.x;
      followY = focus.y;
    }
  } else if (block.follow === 'cursor') {
    const cursor = context.cursor;
    if (cursor && Number.isFinite(cursor.x) && Number.isFinite(cursor.y)) {
      followX = cursor.x;
      followY = cursor.y;
    }
  }

  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const shortSide = Math.min(width, height);

  out.active = true;
  out.opacity = opacity;
  out.strength = strength;
  out.centerX = followX * canvasWidth;
  out.centerY = followY * canvasHeight;
  out.halfWidth = halfWidth;
  out.halfHeight = halfHeight;
  out.rotation = (finite(block.rotation, 0) * Math.PI) / 180;
  out.radius = clamp(finite(block.radius, DEFAULT_BLUR_RADIUS), 0, 0.5) * shortSide;
  out.feather = clamp(finite(block.feather, DEFAULT_BLUR_FEATHER), 0, 0.5) * shortSide;
  return out;
}

/** Convenience wrapper for callers outside the render loop. */
export function sampleBlurAt(block: BlurBlock, time: number, context: BlurContext): BlurSample {
  return writeBlurSample(
    {
      active: false,
      opacity: 0,
      centerX: 0,
      centerY: 0,
      halfWidth: 0,
      halfHeight: 0,
      rotation: 0,
      radius: 0,
      feather: 0,
      strength: 0,
    },
    block,
    time,
    context,
  );
}

/**
 * Axis-aligned bounds of a rotated block, expanded by `padding` pixels.
 * Used for the capture viewport and the scissor rect of the blur pass.
 */
export function writeBlurBounds(
  out: BlurBounds,
  centerX: number,
  centerY: number,
  halfWidth: number,
  halfHeight: number,
  rotation: number,
  padding = 0,
): BlurBounds {
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const pad = Math.max(0, Number.isFinite(padding) ? padding : 0);
  const extentX = Math.abs(halfWidth) * cos + Math.abs(halfHeight) * sin + pad;
  const extentY = Math.abs(halfWidth) * sin + Math.abs(halfHeight) * cos + pad;
  out.x = centerX - extentX;
  out.y = centerY - extentY;
  out.width = extentX * 2;
  out.height = extentY * 2;
  return out;
}

/** Fills `out` with the target point at `time`. */
export type FollowSampler = (time: number, out: Point) => void;

export interface SmoothFollowOptions {
  /** Sampling step in seconds (default 1/60). */
  step?: number;
  /** Exponential time constant in seconds (default 0.18). */
  smoothing?: number;
  /** Number of taps, 1..16 (default 8). */
  taps?: number;
}

/**
 * Deterministic critically-damped approximation of a follow path: a weighted
 * average of the target over the previous few frames. Use it when the host has
 * a raw (unsmoothed) pointer sampler and wants spring-like lag. Preview and
 * export both produce the same value for the same `time`.
 */
export function smoothFollowPoint(
  sampleTarget: FollowSampler,
  time: number,
  options: SmoothFollowOptions = {},
): Point {
  const step = clamp(finite(options.step, 1 / 60), 1 / 240, 1);
  const smoothing = Math.max(0, finite(options.smoothing, 0.18));
  const taps = clamp(Math.round(finite(options.taps, 8)), 1, 16);
  const out: Point = { x: 0, y: 0 };
  const target: Point = { x: 0, y: 0 };

  if (smoothing <= 1e-4 || taps <= 1) {
    sampleTarget(time, out);
    return out;
  }

  let total = 0;
  for (let index = 0; index < taps; index += 1) {
    const weight = Math.exp(-(index * step) / smoothing);
    sampleTarget(time - index * step, target);
    out.x += target.x * weight;
    out.y += target.y * weight;
    total += weight;
  }
  if (total > 0) {
    out.x /= total;
    out.y /= total;
  }
  return out;
}
