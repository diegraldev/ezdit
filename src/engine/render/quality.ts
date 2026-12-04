/**
 * Adaptive preview resolution. The preview measures compositor work per frame
 * (texture uploads + draw submission) and steps the backing-store scale down
 * when it cannot hold 60 fps, then back up when there is headroom. Export never
 * uses this: it always renders at the project resolution.
 */
export const RENDER_SCALES = [1, 0.85, 0.7, 0.55] as const;

/** Compositor work above this leaves no room for the rest of a 16.6 ms frame. */
const SLOW_FRAME_MS = 8;
/** Plenty of headroom; climb back toward full resolution. */
const FAST_FRAME_MS = 4;

/**
 * Step one notch down when compositor work exceeds ~8 ms and one notch up when
 * it stays under ~4 ms. Returns the closest valid step; callers keep an average
 * and a cooldown so it does not oscillate.
 */
export function nextRenderScale(current: number, averageFrameMs: number): number {
  if (!Number.isFinite(averageFrameMs)) return 1;
  let index = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (let candidate = 0; candidate < RENDER_SCALES.length; candidate += 1) {
    const scale = RENDER_SCALES[candidate];
    if (scale === undefined) continue;
    const distance = Math.abs(scale - current);
    if (distance < bestDistance) {
      bestDistance = distance;
      index = candidate;
    }
  }

  if (averageFrameMs > SLOW_FRAME_MS) index = Math.min(index + 1, RENDER_SCALES.length - 1);
  else if (averageFrameMs < FAST_FRAME_MS) index = Math.max(index - 1, 0);
  return RENDER_SCALES[index] ?? 1;
}
