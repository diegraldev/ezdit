import type { TelemetryRect } from '@/engine/telemetry/types';
import type { PipRectSample } from './types';

export type HudRectSpace = 'screen' | 'viewport';

/** Requested HUD window. Document PiP is asked for this exact compact size. */
export const HUD_WIDTH = 300;
export const HUD_HEIGHT = 44;
export const HUD_COLLAPSED_WIDTH = 288;
export const HUD_COLLAPSED_HEIGHT = 40;
export const HUD_DOT_WIDTH = 64;
export const HUD_DOT_HEIGHT = 64;
/** Expanded HUD widths must stay inside this band on every platform. */
export const HUD_MIN_WIDTH = 280;
export const HUD_MAX_WIDTH = 320;
/** A tiled compositor gives us a screen-dominant window; past this it is not a HUD. */
export const HUD_MAX_HEIGHT = 96;

export interface HudSize {
  width: number;
  height: number;
}

export interface ScreenGeometry {
  /** Virtual-desktop origin in CSS pixels (may be negative on a left/top monitor). */
  x: number;
  y: number;
  width: number;
  height: number;
}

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

/**
 * Did the compositor give the PiP document a normal HUD-sized window? A tiled window is much
 * wider/taller than the 280–320 px band, so it is safe to close it and fall back to the overlay.
 * The 64 px dot is intentionally smaller than the band and must still count as compact.
 */
export function isTiledHudSize(size: HudSize): boolean {
  if (size.width <= 0 || size.height <= 0) return true;
  if (size.width > HUD_MAX_WIDTH + 40) return true;
  if (size.height > HUD_MAX_HEIGHT + 40) return true;
  return false;
}

/** Is this window inside the compact band (including the dot and Chromium's minimum size)? */
export function isCompactHudSize(size: HudSize, slack = 8): boolean {
  const width = size.width;
  const dot = width <= HUD_DOT_WIDTH + slack && size.height <= HUD_DOT_HEIGHT + slack;
  if (dot) return true;
  return (
    width >= HUD_MIN_WIDTH - slack &&
    width <= HUD_MAX_WIDTH + slack &&
    size.height <= HUD_MAX_HEIGHT + slack
  );
}

/**
 * Bottom-right placement inside a monitor. niri/Hyprland may tile or ignore this, but X11 and
 * Windows honour it; the returned point is also useful when documenting window rules.
 */
export function hudPosition(
  size: HudSize,
  screen: ScreenGeometry,
  margin = 24,
): { x: number; y: number } {
  return {
    x: Math.max(screen.x, screen.x + screen.width - size.width - margin),
    y: Math.max(screen.y, screen.y + screen.height - size.height - margin),
  };
}

/**
 * Guard against platforms that report a fake full-screen PiP rect (headless Chromium and some
 * Linux compositors). Such a rect would mask the whole take in the editor.
 */
export function isPlausibleHudRect(rect: HudSize, screen: ScreenGeometry): boolean {
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (screen.width <= 0 || screen.height <= 0) return true;
  return !(rect.width > screen.width * 0.6 && rect.height > screen.height * 0.6);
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
