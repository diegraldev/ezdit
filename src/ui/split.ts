/** Pure geometry for the resizable editor panels. */
import { clamp } from './number';

export interface PanelBounds {
  min: number;
  max: number;
  fallback: number;
}

/** Clamp a stored size into the current bounds, falling back when the value is unusable. */
export function resolvePanelSize(stored: string | null, bounds: PanelBounds): number {
  if (stored === null) return bounds.fallback;
  const parsed = Number.parseFloat(stored);
  if (!Number.isFinite(parsed)) return bounds.fallback;
  return clamp(parsed, bounds.min, bounds.max);
}

/** Convert a pointer delta into a panel size. `invert` is used by right/bottom handles. */
export function resizeFromDelta(
  startSize: number,
  delta: number,
  bounds: PanelBounds,
  invert = false,
): number {
  return clamp(startSize + (invert ? -delta : delta), bounds.min, bounds.max);
}

/** Keyboard resize step. Shift accelerates, Alt slows down. */
export function keyboardResizeDelta(step: number, shiftKey: boolean, altKey: boolean): number {
  if (shiftKey) return step * 4;
  if (altKey) return step / 4;
  return step;
}
