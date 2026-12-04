import type { MatteFrame } from './types';

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

/**
 * Bilinear sample of a CPU matte, in normalized top-left UV space. The GPU uses
 * linear filtering on the same data; this helper is the reference for tests and
 * CPU-side debugging.
 */
export function sampleMatteAlpha(frame: MatteFrame, u: number, v: number): number {
  const { width, height, alpha } = frame;
  if (width <= 0 || height <= 0 || alpha.length < width * height) return 0;
  if (width === 1 || height === 1) {
    const x = Math.min(width - 1, Math.max(0, Math.floor(clamp01(u) * width)));
    const y = Math.min(height - 1, Math.max(0, Math.floor(clamp01(v) * height)));
    return (alpha[y * width + x] ?? 0) / 255;
  }

  const x = clamp01(u) * (width - 1);
  const y = clamp01(v) * (height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(width - 1, x0 + 1);
  const y1 = Math.min(height - 1, y0 + 1);
  const fx = x - x0;
  const fy = y - y0;

  const top = (alpha[y0 * width + x0] ?? 0) * (1 - fx) + (alpha[y0 * width + x1] ?? 0) * fx;
  const bottom = (alpha[y1 * width + x0] ?? 0) * (1 - fx) + (alpha[y1 * width + x1] ?? 0) * fx;
  return (top * (1 - fy) + bottom * fy) / 255;
}
