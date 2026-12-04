/**
 * Fusion of Wayland-relative pointer deltas with cursor positions detected in
 * the captured video.
 *
 * On Wayland the companion can only report unaccelerated evdev deltas, so a
 * naive dead reckoning drifts as soon as the compositor applies pointer
 * acceleration. Cursor vision supplies absolute measurements at ~30 Hz. A
 * light complementary/Kalman-style filter combines them: deltas drive a
 * constant-velocity prediction, vision corrects it, and clicks snap to the
 * nearest measurement. Pure logic, no DOM.
 */

import type { CompanionEvent } from './protocol';
import type { MonitorGeometry } from './screenMap';
import { normalizePoint } from './screenMap';
import type { CursorShape, TelemetryEvent } from './types';

export interface VisionSample {
  t: number;
  x: number;
  y: number;
  confidence: number;
  shape?: CursorShape;
}

export interface FusionOptions {
  /** Captured surface in physical pixels. */
  width: number;
  height: number;
  /** Captured monitor in companion coordinate units (absolute backends). */
  monitor?: MonitorGeometry | null;
  /** evdev delta units to captured pixels. 1 is a sane starting point. */
  pointerScale?: number;
  /** How strongly vision pulls the estimate (0..1). */
  visionGain?: number;
  /** Vision older than this does not refine clicks, in seconds. */
  maxVisionGap?: number;
  /** Clicks look this far before/after for a vision measurement, in seconds. */
  clickSnapWindow?: number;
  /** Maximum emitted cursor move rate. */
  moveHz?: number;
  /** Ignore vision samples below this confidence. */
  confidenceFloor?: number;
}

export interface FusionStats {
  moves: number;
  clicks: number;
  visionSamples: number;
  visionClicks: number;
  relativeEvents: number;
  /** Fraction of click events that had a recent vision measurement. */
  visionCoverage: number;
}

export interface FusionResult {
  events: TelemetryEvent[];
  stats: FusionStats;
}

const DEFAULT_OPTIONS = {
  pointerScale: 1,
  visionGain: 0.45,
  maxVisionGap: 0.3,
  clickSnapWindow: 0.25,
  moveHz: 120,
  confidenceFloor: 0.3,
} as const;

interface ResolvedOptions extends Required<Omit<FusionOptions, 'monitor'>> {
  monitor: MonitorGeometry | null;
}

function resolveOptions(options: FusionOptions): ResolvedOptions {
  return {
    width: options.width,
    height: options.height,
    monitor: options.monitor ?? null,
    pointerScale: options.pointerScale ?? DEFAULT_OPTIONS.pointerScale,
    visionGain: options.visionGain ?? DEFAULT_OPTIONS.visionGain,
    maxVisionGap: options.maxVisionGap ?? DEFAULT_OPTIONS.maxVisionGap,
    clickSnapWindow: options.clickSnapWindow ?? DEFAULT_OPTIONS.clickSnapWindow,
    moveHz: options.moveHz ?? DEFAULT_OPTIONS.moveHz,
    confidenceFloor: options.confidenceFloor ?? DEFAULT_OPTIONS.confidenceFloor,
  };
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Normalize an absolute companion point using the monitor, or captured px. */
export function absolutePoint(
  x: number,
  y: number,
  options: Pick<FusionOptions, 'width' | 'height' | 'monitor'>,
): { x: number; y: number } | null {
  const monitor =
    options.monitor ??
    (options.width > 0 && options.height > 0
      ? { x: 0, y: 0, width: options.width, height: options.height }
      : null);
  if (!monitor) return null;
  return normalizePoint(x, y, monitor);
}

function nearestVision(
  samples: readonly VisionSample[],
  t: number,
  window: number,
): VisionSample | null {
  let best: VisionSample | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const sample of samples) {
    const distance = Math.abs(sample.t - t);
    if (distance <= window && distance < bestDistance) {
      best = sample;
      bestDistance = distance;
    }
  }
  return best;
}

interface TimelineItem {
  t: number;
  order: number;
  input?: CompanionEvent;
  vision?: VisionSample;
}

function buildTimeline(
  inputs: readonly CompanionEvent[],
  vision: readonly VisionSample[],
): TimelineItem[] {
  const items: TimelineItem[] = [];
  let order = 0;
  for (const input of inputs) {
    if (Number.isFinite(input.t)) items.push({ t: input.t, order: order++, input });
  }
  for (const sample of vision) {
    if (Number.isFinite(sample.t)) items.push({ t: sample.t, order: order++, vision: sample });
  }
  items.sort((a, b) => a.t - b.t || a.order - b.order);
  return items;
}

/**
 * Fuse events and vision samples into one normalized telemetry track.
 * All returned `t` values are in seconds on the input timeline.
 */
export function fuseTrack(
  inputs: readonly CompanionEvent[],
  vision: readonly VisionSample[],
  options: FusionOptions,
): FusionResult {
  const opts = resolveOptions(options);
  const usableVision = vision
    .filter(
      (sample) =>
        Number.isFinite(sample.t) &&
        Number.isFinite(sample.x) &&
        Number.isFinite(sample.y) &&
        sample.confidence >= opts.confidenceFloor,
    )
    .sort((a, b) => a.t - b.t);
  const timeline = buildTimeline(inputs, usableVision);

  const outputs: TelemetryEvent[] = [];
  const stats: FusionStats = {
    moves: 0,
    clicks: 0,
    visionSamples: usableVision.length,
    visionClicks: 0,
    relativeEvents: 0,
    visionCoverage: 0,
  };

  const firstVision = usableVision[0];
  let x = 0.5;
  let y = 0.5;
  let initialized = false;
  for (const input of inputs) {
    let point: { x: number; y: number } | null = null;
    if (input.kind === 'move') {
      point = absolutePoint(input.x, input.y, opts);
    } else if (
      (input.kind === 'down' || input.kind === 'up' || input.kind === 'wheel') &&
      input.x !== undefined &&
      input.y !== undefined
    ) {
      point = absolutePoint(input.x, input.y, opts);
    }
    if (point) {
      x = point.x;
      y = point.y;
      initialized = true;
      break;
    }
  }
  if (!initialized && firstVision) {
    x = firstVision.x;
    y = firstVision.y;
    initialized = true;
  }

  let vx = 0;
  let vy = 0;
  let lastT = 0;
  let lastEmit = Number.NEGATIVE_INFINITY;
  let lastShape: CursorShape | null = null;
  let emittedInitial = false;
  const emitInterval = 1 / Math.max(1, opts.moveHz);

  const emitMove = (t: number, force = false): void => {
    if (!force && t - lastEmit < emitInterval) return;
    const time = Math.max(0, t);
    outputs.push({ kind: 'move', t: time, x: clamp01(x), y: clamp01(y) });
    lastEmit = t;
    stats.moves += 1;
  };
  const emitCursor = (t: number, shape: CursorShape): void => {
    if (shape === lastShape) return;
    lastShape = shape;
    outputs.push({ kind: 'cursor', t: Math.max(0, t), shape });
  };
  const predict = (t: number): void => {
    const dt = Math.max(0, Math.min(0.2, t - lastT));
    if (dt === 0) return;
    x = clamp01(x + vx * dt * 0.92);
    y = clamp01(y + vy * dt * 0.92);
    vx *= 0.92;
    vy *= 0.92;
    lastT = t;
  };
  const measure = (sample: VisionSample, t: number, dt: number): void => {
    predict(t);
    const alpha = Math.min(0.9, opts.visionGain * (0.5 + 0.5 * sample.confidence));
    const errorX = sample.x - x;
    const errorY = sample.y - y;
    x = clamp01(x + errorX * alpha);
    y = clamp01(y + errorY * alpha);
    vx = vx * 0.6 + (errorX / dt) * 0.4 * alpha;
    vy = vy * 0.6 + (errorY / dt) * 0.4 * alpha;
    lastT = t;
  };

  for (const item of timeline) {
    const dt = Math.max(1e-3, Math.min(0.2, item.t - lastT));
    if (!emittedInitial && initialized) {
      emitMove(0, true);
      emittedInitial = true;
    }
    if (item.vision) {
      measure(item.vision, item.vision.t, dt);
      if (item.vision.shape) emitCursor(item.vision.t, item.vision.shape);
      emitMove(item.vision.t);
      continue;
    }
    const input = item.input;
    if (!input) continue;
    predict(input.t);

    switch (input.kind) {
      case 'move': {
        if (input.x === undefined) break;
        const point = absolutePoint(input.x, input.y, opts);
        if (!point) break; // off the captured monitor
        x = point.x;
        y = point.y;
        vx = 0;
        vy = 0;
        emitMove(input.t, true);
        break;
      }
      case 'rel': {
        stats.relativeEvents += 1;
        const dx = (input.dx * opts.pointerScale) / Math.max(1, opts.width);
        const dy = (input.dy * opts.pointerScale) / Math.max(1, opts.height);
        x = clamp01(x + dx);
        y = clamp01(y + dy);
        vx = vx * 0.7 + (dx / dt) * 0.3;
        vy = vy * 0.7 + (dy / dt) * 0.3;
        lastT = input.t;
        emitMove(input.t);
        break;
      }
      case 'down':
      case 'up': {
        stats.clicks += 1;
        let point: { x: number; y: number } | null = null;
        if (input.x !== undefined && input.y !== undefined) {
          point = absolutePoint(input.x, input.y, opts);
          if (!point) break; // click on another monitor
        } else {
          const sample = nearestVision(usableVision, input.t, opts.clickSnapWindow);
          if (sample) {
            const age = Math.abs(input.t - sample.t);
            if (age <= opts.maxVisionGap) {
              const weight = Math.min(0.9, 0.55 + 0.45 * sample.confidence);
              x = clamp01(x + (sample.x - x) * weight);
              y = clamp01(y + (sample.y - y) * weight);
              stats.visionClicks += 1;
            }
          }
          point = { x, y };
        }
        outputs.push({
          kind: input.kind,
          t: Math.max(0, input.t),
          x: clamp01(point.x),
          y: clamp01(point.y),
          button: input.button,
        });
        break;
      }
      case 'wheel': {
        let point: { x: number; y: number } | null = null;
        if (input.x !== undefined && input.y !== undefined) {
          point = absolutePoint(input.x, input.y, opts);
          if (!point) break;
        } else {
          point = { x, y };
        }
        outputs.push({
          kind: 'wheel',
          t: Math.max(0, input.t),
          x: clamp01(point.x),
          y: clamp01(point.y),
          dx: input.dx,
          dy: input.dy,
        });
        break;
      }
      case 'key': {
        outputs.push({
          kind: 'key',
          t: Math.max(0, input.t),
          key: input.key,
          code: input.code,
          modifiers: input.modifiers,
          down: input.down,
        });
        break;
      }
    }
  }

  if (stats.clicks > 0) stats.visionCoverage = stats.visionClicks / stats.clicks;
  outputs.sort((a, b) => a.t - b.t);
  return { events: outputs, stats };
}
