import type { TelemetryRect } from '@/engine/telemetry/types';
import type { PipRectSample } from './types';

export type HudRectSpace = 'screen' | 'viewport';

/** A raw HUD rect. `screen` is virtual-desktop CSS pixels, `viewport` is client pixels. */
export interface HudRect {
  t: number;
  x: number;
  y: number;
  w: number;
  h: number;
  space: HudRectSpace;
  collapsed: boolean;
}

/** Origin and size of the captured surface in the rect's own space. */
export interface HudRectMapping {
  originX: number;
  originY: number;
  width: number;
  height: number;
}

export interface HudRectTrackerOptions {
  /** Re-record an unchanged rect at least this often. Default 1s. */
  heartbeatSeconds?: number;
  /** Ignore sub-pixel/no-op movement. Default 2px. */
  minDeltaPx?: number;
}

/**
 * Keeps the panel's position history small: sample on real movement or once per heartbeat while it
 * stays put. Pure, so the session can feed it from either a Document PiP window or an in-page HUD.
 */
export class HudRectTracker {
  private readonly rects: HudRect[] = [];
  private last: HudRect | null = null;
  private readonly heartbeat: number;
  private readonly minDelta: number;

  constructor(options: HudRectTrackerOptions = {}) {
    this.heartbeat = options.heartbeatSeconds ?? 1;
    this.minDelta = options.minDeltaPx ?? 2;
  }

  sample(rect: HudRect): boolean {
    const last = this.last;
    const changed =
      !last ||
      last.space !== rect.space ||
      last.collapsed !== rect.collapsed ||
      Math.abs(rect.x - last.x) >= this.minDelta ||
      Math.abs(rect.y - last.y) >= this.minDelta ||
      Math.abs(rect.w - last.w) >= this.minDelta ||
      Math.abs(rect.h - last.h) >= this.minDelta;
    const due = !last || rect.t - last.t >= this.heartbeat;
    if (!changed && !due) return false;
    this.rects.push(rect);
    this.last = rect;
    return true;
  }

  get samples(): readonly HudRect[] {
    return this.rects;
  }

  clear(): void {
    this.rects.length = 0;
    this.last = null;
  }
}

/** Normalize raw rects into the canonical `TelemetryRect` space (0..1 of the captured surface). */
export function normalizeHudRects(
  rects: readonly HudRect[],
  mapping: HudRectMapping,
): TelemetryRect[] {
  const width = Math.max(1, mapping.width);
  const height = Math.max(1, mapping.height);
  return rects.map((rect) => ({
    t: rect.t,
    x: (rect.x - mapping.originX) / width,
    y: (rect.y - mapping.originY) / height,
    w: rect.w / width,
    h: rect.h / height,
  }));
}

/** Screen-space samples for `RecordingResult.pipRects` (only meaningful for Document PiP). */
export function pipRectsFromSamples(rects: readonly HudRect[]): PipRectSample[] {
  return rects
    .filter((rect) => rect.space === 'screen')
    .map((rect) => ({
      t: rect.t,
      screenX: rect.x,
      screenY: rect.y,
      width: rect.w,
      height: rect.h,
      collapsed: rect.collapsed,
    }));
}
