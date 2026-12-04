/** Format seconds as `m:ss.cc` for transport readouts. */
export function formatTimecode(seconds: number, withCentis = false): string {
  const safe = Number.isFinite(seconds) ? Math.max(seconds, 0) : 0;
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const centis = Math.floor((safe % 1) * 100);
  const base = `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  return withCentis ? `${base}.${String(centis).padStart(2, '0')}` : base;
}

/** Format seconds as `0:00` (used in the timeline ruler). */
export function formatRulerTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const minutes = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}
