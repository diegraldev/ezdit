/** Fallback frame rate for callers that do not know the project yet. */
export const DEFAULT_TIMECODE_FPS = 60;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function safeFps(fps: number): number {
  if (!Number.isFinite(fps) || fps <= 0) return DEFAULT_TIMECODE_FPS;
  return Math.min(240, Math.max(1, Math.round(fps)));
}

/**
 * Format seconds as editor timecode `HH:MM:SS:FF` at the given frame rate.
 *
 * The optional boolean form is retained for callers written before 4a; it
 * still returns a full timecode and falls back to {@link DEFAULT_TIMECODE_FPS}.
 */
export function formatTimecode(seconds: number, fps?: number): string;
export function formatTimecode(seconds: number, legacyWithFrames?: boolean): string;
export function formatTimecode(
  seconds: number,
  fpsOrLegacy: number | boolean = DEFAULT_TIMECODE_FPS,
): string {
  const fps = typeof fpsOrLegacy === 'number' ? safeFps(fpsOrLegacy) : DEFAULT_TIMECODE_FPS;
  const safe = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  // `+ 1e-6` keeps a value that landed exactly on a frame boundary from
  // flooring to the previous frame through float error.
  const totalFrames = Math.floor(safe * fps + 1e-6);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const secs = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  return `${pad(hours)}:${pad(minutes)}:${pad(secs)}:${pad(frames)}`;
}

/**
 * Format seconds for the ruler. Pass `fractionDigits` to show a decimal when
 * the zoom level needs sub-second ticks.
 */
export function formatRulerTime(seconds: number, fractionDigits = 0): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const base = `${minutes}:${String(secs).padStart(2, '0')}`;
  if (fractionDigits <= 0) return base;
  const fraction = Math.floor((safe % 1) * 10 ** fractionDigits);
  return `${base}.${String(fraction).padStart(fractionDigits, '0')}`;
}

/** Compact duration label for clip headers. */
export function formatDuration(seconds: number): string {
  const safe = Math.max(0, seconds);
  if (safe >= 60) return formatRulerTime(safe, safe < 600 ? 1 : 0);
  return `${safe.toFixed(1)}s`;
}
