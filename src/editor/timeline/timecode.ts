/** Format seconds as `m:ss.cc` for transport readouts. */
export function formatTimecode(seconds: number, withCentis = false): string {
  const safe = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe % 1) * 100);
  const base = `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return withCentis ? `${base}.${String(centis).padStart(2, '0')}` : base;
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
