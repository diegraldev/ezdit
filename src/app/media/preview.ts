import type { MediaKind } from './types';

/**
 * Pure rules for the media bin's hover previews. A card previews a short, looping window of the
 * source instead of playing the whole take, so hovering never decodes or streams more than a few
 * seconds and the bin stays responsive with a large library.
 */

/** Hover/focus dwell before a preview starts. */
export const PREVIEW_HOVER_DELAY_MS = 250;

/** Preferred preview length. Short sources play in full. */
export const PREVIEW_MIN_DURATION = 3;
export const PREVIEW_MAX_DURATION = 5;

/** Modest level so a hovered card never competes with the editor's own audio. */
export const PREVIEW_VOLUME = 0.35;

/** Loop just before the window end so a decoded frame never lands past it. */
export const PREVIEW_LOOP_MARGIN = 0.05;

export interface PreviewWindow {
  /** Source time where the preview starts, in seconds. */
  start: number;
  /** How long the loop runs, in seconds. Never longer than the source. */
  duration: number;
}

/** Images have no time dimension; video and audio can both preview. */
export function isPreviewable(kind: MediaKind): boolean {
  return kind === 'video' || kind === 'audio';
}

function validDuration(value: number | undefined): number | null {
  return value !== undefined && Number.isFinite(value) && value > 0 ? value : null;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Pick the source window for a preview.
 *
 * Video starts slightly past the first frame (title cards and setup are rarely representative);
 * audio starts at the beginning, where a voiceover or take usually announces itself. Unknown or
 * invalid durations fall back to a three second window from the start, which the media element
 * can still seek and loop safely.
 */
export function previewWindow(kind: MediaKind, sourceDuration?: number): PreviewWindow | null {
  if (!isPreviewable(kind)) return null;

  const total = validDuration(sourceDuration);
  if (total === null) return { start: 0, duration: PREVIEW_MIN_DURATION };

  const duration = Math.min(total, PREVIEW_MAX_DURATION);
  if (duration <= PREVIEW_MIN_DURATION) return { start: 0, duration: round(duration) };

  const skip = kind === 'video' ? Math.min(total * 0.08, total - duration) : 0;
  return { start: round(Math.max(0, skip)), duration: round(duration) };
}

/**
 * Where the playhead should jump back to, or `null` while the current time is still inside the
 * window. Used by the preview ticker to loop without `HTMLMediaElement.loop`, which would replay
 * the whole file.
 */
export function previewLoopTarget(currentTime: number, window: PreviewWindow): number | null {
  if (!Number.isFinite(currentTime)) return null;
  const end = window.start + window.duration;
  return currentTime >= end - PREVIEW_LOOP_MARGIN ? window.start : null;
}
