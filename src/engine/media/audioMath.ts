/** Pure audio window math, shared by the decoder and tests. */

export interface AudioRange {
  /** Clamped start in seconds. */
  start: number;
  /** Clamped end in seconds. */
  end: number;
  /** First decoded frame. */
  frameStart: number;
  /** End frame (exclusive). */
  frameEnd: number;
  /** Frames in the destination buffer. */
  length: number;
}

export function planAudioRange(
  duration: number,
  sampleRate: number,
  start = 0,
  end = duration,
): AudioRange {
  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const safeRate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48000;
  const from = Math.min(Math.max(Number.isFinite(start) ? start : 0, 0), safeDuration);
  const to = Math.min(Math.max(Number.isFinite(end) ? end : safeDuration, from), safeDuration);
  const frameStart = Math.floor(from * safeRate);
  const frameEnd = Math.max(frameStart, Math.ceil(to * safeRate));
  return { start: from, end: to, frameStart, frameEnd, length: frameEnd - frameStart };
}

export interface ChunkPlacement {
  /** First frame to copy from the decoded chunk. */
  sourceStart: number;
  /** End frame (exclusive) to copy from the decoded chunk. */
  sourceEnd: number;
  /** First frame in the destination buffer. */
  destinationStart: number;
}

/**
 * Place a decoded chunk (starting at `timestamp`) into a destination buffer whose
 * first frame is `frameStart`. Returns `null` when the chunk is fully outside.
 */
export function placeAudioChunk(
  timestamp: number,
  frameCount: number,
  sampleRate: number,
  frameStart: number,
  frameEnd: number,
): ChunkPlacement | null {
  if (!(sampleRate > 0) || !(frameCount > 0) || frameEnd <= frameStart) return null;
  if (!Number.isFinite(timestamp)) return null;

  const chunkStart = Math.round(timestamp * sampleRate);
  const sourceStart = Math.max(0, frameStart - chunkStart);
  const sourceEnd = Math.min(frameCount, frameEnd - chunkStart);
  if (sourceEnd <= sourceStart) return null;

  return {
    sourceStart,
    sourceEnd,
    destinationStart: chunkStart + sourceStart - frameStart,
  };
}

/** Decoded PCM size in bytes, for budgeting before a full decode. */
export function estimateAudioBytes(duration: number, channels: number, sampleRate: number): number {
  return Math.max(0, Math.ceil(duration * channels * sampleRate * 4));
}
