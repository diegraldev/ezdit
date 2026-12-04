/** Pure waveform helpers: bucket planning and incremental min/max peaks. */

export interface PeakAccumulatorOptions {
  start: number;
  end: number;
  sampleRate: number;
  buckets: number;
}

export const MIN_PEAK_BUCKETS = 64;
export const MAX_PEAK_BUCKETS = 2000;
export const PEAKS_PER_SECOND = 32;

/** Sensible bucket count for a timeline strip at ~32 peaks per second. */
export function defaultPeakBuckets(duration: number): number {
  if (!(duration > 0)) return MIN_PEAK_BUCKETS;
  const buckets = Math.round(duration * PEAKS_PER_SECOND);
  return Math.min(MAX_PEAK_BUCKETS, Math.max(MIN_PEAK_BUCKETS, buckets));
}

export interface PeakRange {
  start: number;
  end: number;
  duration: number;
}

/** Clamp a requested waveform window to the media duration. */
export function normalizePeakRange(duration: number, start = 0, end = duration): PeakRange {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const from = Math.min(Math.max(Number.isFinite(start) ? start : 0, 0), safeDuration);
  const to = Math.min(Math.max(Number.isFinite(end) ? end : safeDuration, from), safeDuration);
  return { start: from, end: to, duration: to - from };
}

/**
 * Builds min/max pairs from decoded audio without keeping the track in memory.
 * Push one chunk at a time; `finish` returns interleaved `[min, max]` pairs.
 */
export class PeakAccumulator {
  readonly start: number;
  readonly end: number;
  readonly sampleRate: number;
  readonly buckets: number;
  private readonly mins: Float32Array;
  private readonly maxes: Float32Array;

  constructor(options: PeakAccumulatorOptions) {
    const buckets = Math.max(1, Math.floor(options.buckets));
    this.buckets = buckets;
    this.start = options.start;
    this.end = Math.max(options.start, options.end);
    this.sampleRate = options.sampleRate > 0 ? options.sampleRate : 1;
    this.mins = new Float32Array(buckets).fill(1);
    this.maxes = new Float32Array(buckets).fill(-1);
  }

  /**
   * Push one decoded chunk. `timestamp` is the chunk start in seconds; every
   * channel is averaged to mono before min/max tracking.
   */
  pushChannels(channels: readonly ArrayLike<number>[], timestamp: number): void {
    if (channels.length === 0) return;
    let frames = Number.POSITIVE_INFINITY;
    for (const channel of channels) frames = Math.min(frames, channel.length);
    if (!Number.isFinite(frames) || frames <= 0) return;

    const span = this.end - this.start;
    if (!(span > 0)) return;

    const bucketScale = this.buckets / span;
    const invChannels = 1 / channels.length;

    for (let i = 0; i < frames; i += 1) {
      const time = timestamp + i / this.sampleRate;
      if (time < this.start || time >= this.end) continue;

      const index = Math.min(
        this.buckets - 1,
        Math.max(0, Math.floor((time - this.start) * bucketScale)),
      );
      let value = 0;
      for (const channel of channels) value += channel[i] ?? 0;
      value *= invChannels;

      const previousMin = this.mins[index] ?? 1;
      const previousMax = this.maxes[index] ?? -1;
      if (value < previousMin) this.mins[index] = value;
      if (value > previousMax) this.maxes[index] = value;
    }
  }

  /** Interleaved min/max pairs. Buckets with no samples are silence (`0, 0`). */
  finish(): Float32Array {
    const peaks = new Float32Array(this.buckets * 2);
    for (let i = 0; i < this.buckets; i += 1) {
      const min = this.mins[i] ?? 0;
      const max = this.maxes[i] ?? 0;
      if (max < min) {
        peaks[i * 2] = 0;
        peaks[i * 2 + 1] = 0;
      } else {
        peaks[i * 2] = min;
        peaks[i * 2 + 1] = max;
      }
    }
    return peaks;
  }
}
