/** Numeric helpers shared by Slider, NumberScrub and the inspector. */

export function clamp(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.min(Math.max(value, min), max);
}

export function decimalsForStep(step: number): number {
  if (!Number.isFinite(step) || step <= 0) return 0;
  const text = String(step);
  if (text.includes('e-')) return Math.min(6, Number(text.split('e-')[1] ?? 0));
  const dot = text.indexOf('.');
  return dot === -1 ? 0 : Math.min(6, text.length - dot - 1);
}

export function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(step) || step <= 0) return value;
  const snapped = Math.round((value + Number.EPSILON) / step) * step;
  return Number(snapped.toFixed(decimalsForStep(step)));
}

export function formatNumber(value: number, step: number, suffix = ''): string {
  const decimals = decimalsForStep(step);
  return `${value.toFixed(decimals)}${suffix}`;
}

export type ScrubModifier = 'coarse' | 'fine' | null;

/**
 * Map horizontal drag distance to a value. One pixel moves one step; hold Shift
 * for ×10 and Alt for ÷10. The result is snapped to the step and clamped.
 */
export function scrubValue(
  start: number,
  deltaPixels: number,
  options: { step: number; min: number; max: number; modifier?: ScrubModifier },
): number {
  const modifierScale = options.modifier === 'coarse' ? 10 : options.modifier === 'fine' ? 0.1 : 1;
  const raw = start + deltaPixels * options.step * modifierScale;
  return clamp(roundToStep(raw, options.step), options.min, options.max);
}

export function parseNumericInput(value: string, fallback: number): number {
  const parsed = Number.parseFloat(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Percentage (0..100) of a value inside a range, safe for zero-width ranges. */
export function percentOf(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return clamp(((value - min) / (max - min)) * 100, 0, 100);
}
