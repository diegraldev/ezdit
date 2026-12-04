/** Pure filmstrip planning: where to sample thumbnails along the timeline. */

export const DEFAULT_FILMSTRIP_WIDTH = 160;
export const DEFAULT_FILMSTRIP_INTERVAL = 1;
export const MAX_FILMSTRIP_FRAMES = 120;

export interface FilmstripPlanOptions {
  count?: number;
  interval?: number;
}

/**
 * Evenly spaced sample times inside `[0, duration)`. One thumbnail per second by
 * default, capped so a long recording cannot spawn thousands of decodes.
 */
export function planFilmstripTimes(duration: number, options: FilmstripPlanOptions = {}): number[] {
  if (!(duration > 0)) return [0];

  const interval =
    options.interval && options.interval > 0 ? options.interval : DEFAULT_FILMSTRIP_INTERVAL;
  const requested =
    options.count && options.count > 0 ? options.count : Math.ceil(duration / interval);
  const count = Math.min(MAX_FILMSTRIP_FRAMES, Math.max(1, Math.floor(requested)));
  const step = duration / count;

  const times: number[] = [];
  for (let i = 0; i < count; i += 1) {
    times.push(Number(Math.min(duration - 1e-4, (i + 0.5) * step).toFixed(6)));
  }
  return times;
}
