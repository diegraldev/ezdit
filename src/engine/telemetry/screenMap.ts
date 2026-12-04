/**
 * Convert companion desktop coordinates into normalized coordinates of the
 * monitor that was actually captured. Geometry units follow the companion:
 * physical pixels on Windows/X11, logical points on macOS.
 */

import type { CompanionDisplay } from './protocol';

export interface MonitorGeometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface NormalizedPoint {
  x: number;
  y: number;
}

export interface CapturedSurface {
  width: number;
  height: number;
}

/**
 * Normalize a desktop point to (0..1, 0..1) inside the captured monitor.
 * Returns null when the point is outside the monitor: clicks on another screen
 * are not visible in the recording and must not create zoom keyframes.
 */
export function normalizePoint(
  x: number,
  y: number,
  monitor: MonitorGeometry,
): NormalizedPoint | null {
  if (!Number.isFinite(x) || !Number.isFinite(y) || monitor.width <= 0 || monitor.height <= 0) {
    return null;
  }
  const nx = (x - monitor.x) / monitor.width;
  const ny = (y - monitor.y) / monitor.height;
  if (nx < 0 || nx > 1 || ny < 0 || ny > 1) return null;
  return { x: nx, y: ny };
}

/**
 * Pick the display that best matches the captured surface. Captured sizes are
 * physical pixels; display bounds are in companion units, so both candidates
 * are compared after applying the display scale.
 */
export function resolveMonitor(
  displays: readonly CompanionDisplay[],
  captured: CapturedSurface | null,
): MonitorGeometry | null {
  if (displays.length === 0) {
    if (!captured || captured.width <= 0 || captured.height <= 0) return null;
    // Single-display X11/Windows: the companion origin is the desktop origin.
    return { x: 0, y: 0, width: captured.width, height: captured.height };
  }
  if (displays.length === 1) {
    const only = displays[0];
    return only ? { x: only.x, y: only.y, width: only.width, height: only.height } : null;
  }
  if (!captured || captured.width <= 0 || captured.height <= 0) {
    const first = displays[0];
    return first ? { x: first.x, y: first.y, width: first.width, height: first.height } : null;
  }

  let best: CompanionDisplay | null = null;
  let bestScore = Number.POSITIVE_INFINITY;
  for (const display of displays) {
    const physicalWidth = display.width * display.scale;
    const physicalHeight = display.height * display.scale;
    const widthError = Math.abs(physicalWidth - captured.width) / captured.width;
    const heightError = Math.abs(physicalHeight - captured.height) / captured.height;
    const score = widthError + heightError;
    if (score < bestScore) {
      bestScore = score;
      best = display;
    }
  }
  return best ? { x: best.x, y: best.y, width: best.width, height: best.height } : null;
}

/** Center of the captured surface in normalized coordinates. */
export const CENTER: NormalizedPoint = { x: 0.5, y: 0.5 };
