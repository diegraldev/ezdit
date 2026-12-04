/** Pure frame math shared by the provider, the cache and tests. */

export const DEFAULT_FRAME_CACHE_BYTES = 128 * 1024 * 1024;
export const DEFAULT_FRAME_CACHE_ENTRIES = 120;
export const DEFAULT_LOOK_AHEAD_FRAMES = 8;

export interface FrameSpan {
  timestamp: number;
  duration: number;
}

const EPSILON = 1e-4;

/**
 * Approximate decoded size of a frame. YUV 4:2:0 is 1.5 bytes per pixel, which
 * is the common case for WebCodecs output; RGBA sources overestimate enough to
 * stay on the safe side of the budget.
 */
export function estimateFrameBytes(width: number, height: number): number {
  const w = Number.isFinite(width) ? Math.max(0, width) : 0;
  const h = Number.isFinite(height) ? Math.max(0, height) : 0;
  return Math.max(1, Math.ceil(w * h * 1.5));
}

export function frameKey(assetId: string, timestamp: number): string {
  return `${assetId}#${Math.round(Math.max(0, timestamp) * 1e6)}`;
}

export function clampTime(time: number, duration: number): number {
  if (!Number.isFinite(time)) return 0;
  if (!(duration > 0)) return 0;
  return Math.min(Math.max(0, time), Math.max(0, duration - EPSILON));
}

/** Does the decoded frame cover `time`? */
export function frameCovers(frame: FrameSpan, time: number): boolean {
  const end = frame.timestamp + Math.max(frame.duration, 0);
  return time >= frame.timestamp - EPSILON && time < end + EPSILON;
}

/** Snap a time to the start of a constant-frame-rate frame. */
export function frameTimeFor(time: number, fps: number | null): number {
  if (!fps || !Number.isFinite(fps) || fps <= 0) return Math.max(0, time);
  return Math.max(0, Math.floor(time * fps + 1e-6) / fps);
}

/**
 * Timestamps for look-ahead decoding. Starts at the next frame boundary, so the
 * current frame is never decoded twice.
 */
export function planPrefetchTimes(fromTime: number, fps: number, count: number): number[] {
  if (!(fps > 0) || !(count > 0)) return [];
  const start = Math.max(0, fromTime);
  const first = Math.ceil(start * fps + 1e-6) / fps;
  const times: number[] = [];
  for (let i = 0; i < Math.floor(count); i += 1) {
    times.push(Number((first + i / fps).toFixed(6)));
  }
  return times;
}

/** Is a decoded frame close enough to the requested time to count as exact? */
export function isExactFor(frame: FrameSpan, time: number): boolean {
  return frameCovers(frame, time);
}

/** Distance from a time to the closest frame start, in seconds. */
export function distanceToFrame(frame: FrameSpan, time: number): number {
  if (frameCovers(frame, time)) return 0;
  return Math.min(
    Math.abs(time - frame.timestamp),
    Math.abs(time - (frame.timestamp + frame.duration)),
  );
}
