import type { Mask, MatteSmoothingOptions } from './types';

export const DEFAULT_MASK_SMOOTHING: MatteSmoothingOptions = {
  smoothing: 0.35,
  feather: 2,
  threshold: 0,
  softness: 0.08,
};

export interface MaskFrame {
  width: number;
  height: number;
  alpha: Float32Array;
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function smoothstep(edge0: number, edge1: number, value: number): number {
  if (edge1 <= edge0) return value < edge0 ? 0 : 1;
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function clampIndex(value: number, max: number): number {
  if (value < 0) return 0;
  if (value > max) return max;
  return value;
}

/**
 * Sliding-window box blur along one axis. The window is clamped at the borders so
 * the mask edge does not fade to transparent.
 */
function blurAxis(
  src: Float32Array,
  dst: Float32Array,
  width: number,
  height: number,
  radius: number,
  horizontal: boolean,
): void {
  const lines = horizontal ? height : width;
  const length = horizontal ? width : height;
  const stride = horizontal ? 1 : width;
  const window = radius * 2 + 1;
  const last = length - 1;

  for (let line = 0; line < lines; line += 1) {
    const base = horizontal ? line * width : line;
    let sum = 0;
    for (let offset = -radius; offset <= radius; offset += 1) {
      sum += src[base + clampIndex(offset, last) * stride] ?? 0;
    }
    for (let index = 0; index < length; index += 1) {
      dst[base + index * stride] = sum / window;
      const outgoing = src[base + clampIndex(index - radius, last) * stride] ?? 0;
      const incoming = src[base + clampIndex(index + radius + 1, last) * stride] ?? 0;
      sum += incoming - outgoing;
    }
  }
}

/**
 * Three box passes approximate a Gaussian close enough for a 256 px mask and are
 * much cheaper than a true gaussian at 30 fps.
 */
export function featherMask(
  src: Float32Array,
  width: number,
  height: number,
  radius: number,
  tmp?: Float32Array,
  out?: Float32Array,
): Float32Array {
  const size = width * height;
  if (size === 0) return new Float32Array(0);
  const clampedRadius = Math.max(0, Math.min(12, Math.round(radius)));
  if (clampedRadius === 0 || width < 2 || height < 2) return new Float32Array(src);

  const first = tmp && tmp.length === size ? tmp : new Float32Array(size);
  const second = out && out.length === size ? out : new Float32Array(size);

  blurAxis(src, first, width, height, clampedRadius, true);
  blurAxis(first, second, width, height, clampedRadius, false);
  // A second pass removes the boxy corners without a visible extra halo.
  blurAxis(second, first, width, height, clampedRadius, true);
  blurAxis(first, second, width, height, clampedRadius, false);
  return second;
}

/** Apply a soft cut-off. `threshold = 0` is a no-op so raw confidence survives. */
export function thresholdMask(
  alpha: Float32Array,
  threshold: number,
  softness: number,
  out?: Float32Array,
): Float32Array {
  const result = out && out.length === alpha.length ? out : new Float32Array(alpha.length);
  const cut = clamp01(threshold);
  if (cut === 0) {
    result.set(alpha);
    return result;
  }
  const half = Math.max(0.001, softness) / 2;
  const low = cut - half;
  const high = cut + half;
  for (let index = 0; index < alpha.length; index += 1) {
    result[index] = smoothstep(low, high, alpha[index] ?? 0);
  }
  return result;
}

/**
 * MediaPipe's multiclass model exposes one confidence mask per class. The person
 * is everything that is not the background class.
 */
export function personAlphaFromMasks(masks: Float32Array[], backgroundIndex = 0): Float32Array {
  const background = masks[backgroundIndex];
  if (!background) return new Float32Array(0);
  const alpha = new Float32Array(background.length);
  for (let index = 0; index < background.length; index += 1) {
    alpha[index] = clamp01(1 - (background[index] ?? 1));
  }
  return alpha;
}

/** 8-bit alpha for uploading a single-channel texture. */
export function maskToUint8(alpha: Float32Array): Uint8Array {
  const data = new Uint8Array(alpha.length);
  for (let index = 0; index < alpha.length; index += 1) {
    data[index] = Math.round(clamp01(alpha[index] ?? 0) * 255);
  }
  return data;
}

export function maskFrameFromMask(mask: Mask): MaskFrame {
  return { width: mask.width, height: mask.height, alpha: mask.alpha };
}

/**
 * Stateful temporal smoother: lerp with the previous mask, optional soft threshold
 * then feather. Buffers are reused between frames; results are copied so the
 * caller can keep them while the next frame is processed.
 */
export class MaskSmoother {
  readonly options: MatteSmoothingOptions;
  private width = 0;
  private height = 0;
  private previous: Float32Array | null = null;
  private work: Float32Array | null = null;
  private tmp: Float32Array | null = null;
  private feathered: Float32Array | null = null;

  constructor(options: Partial<MatteSmoothingOptions> = {}) {
    this.options = {
      smoothing: clamp01(options.smoothing ?? DEFAULT_MASK_SMOOTHING.smoothing),
      feather: Math.max(0, options.feather ?? DEFAULT_MASK_SMOOTHING.feather),
      threshold: clamp01(options.threshold ?? DEFAULT_MASK_SMOOTHING.threshold),
      softness: Math.max(0.001, options.softness ?? DEFAULT_MASK_SMOOTHING.softness),
    };
  }

  reset(): void {
    this.width = 0;
    this.height = 0;
    this.previous = null;
    this.work = null;
    this.tmp = null;
    this.feathered = null;
  }

  apply(next: MaskFrame): MaskFrame {
    const { width, height } = next;
    const size = width * height;
    if (width <= 0 || height <= 0 || size === 0) {
      return { width: 0, height: 0, alpha: new Float32Array(0) };
    }

    if (this.width !== width || this.height !== height || this.work?.length !== size) {
      this.width = width;
      this.height = height;
      this.previous = new Float32Array(size);
      this.work = new Float32Array(size);
      this.tmp = new Float32Array(size);
      this.feathered = new Float32Array(size);
    }

    const previous = this.previous;
    const work = this.work;
    const tmp = this.tmp;
    const feathered = this.feathered;
    if (!previous || !work || !tmp || !feathered) {
      return { width, height, alpha: new Float32Array(next.alpha) };
    }

    const weight = this.options.smoothing;
    for (let index = 0; index < size; index += 1) {
      const current = clamp01(next.alpha[index] ?? 0);
      const blended = (previous[index] ?? 0) * (1 - weight) + current * weight;
      work[index] = blended;
      previous[index] = blended;
    }

    thresholdMask(work, this.options.threshold, this.options.softness, work);

    let result = work;
    if (this.options.feather > 0) {
      result = featherMask(work, width, height, this.options.feather, tmp, feathered);
    }

    // Copy so the caller's mask stays valid after the next frame reuses the buffers.
    return { width, height, alpha: new Float32Array(result) };
  }
}
