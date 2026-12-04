/**
 * Apply auto-zoom to one timeline clip.
 *
 * `buildZoomSegments` works in recording time, but a clip can start anywhere on the timeline and
 * trim into its source. This module remaps the planner output by `clip.start - clip.sourceIn`,
 * drops blocks outside the clip's visible window, clamps partially visible ones and appends the
 * result to `Project.zooms` without touching user-authored blocks.
 */

import { type Clip, findClip, type Project } from '@/state/schema';
import type { TelemetryTrack } from '../telemetry/types';
import { type AutoZoomOptions, buildZoomSegments } from './autoZoom';
import { clamp, clamp01 } from './motion';
import type { ZoomEase, ZoomSegment, ZoomSpotlight } from './types';

/** Spotlight applied when `spotlight: true`. Matches the planner's authored defaults. */
const DEFAULT_SPOTLIGHT: ZoomSpotlight = {
  enabled: true,
  dim: 0.55,
  radius: 0.55,
  feather: 0.35,
};

/**
 * `true` enables the default spotlight, an object customises it and `false` disables it.
 * Omitting the option keeps the planner's spotlight state, which is disabled by default.
 */
export type AutoZoomSpotlightOption = boolean | Partial<ZoomSpotlight>;

export interface ApplyAutoZoomOptions extends AutoZoomOptions {
  /** Add a spotlight to generated blocks; omitted keeps the planner default (off). */
  spotlight?: AutoZoomSpotlightOption;
  /** Ease for generated blocks; defaults to the planner's `spring`. */
  ease?: ZoomEase;
  /**
   * Replace this clip's previously generated blocks instead of appending to them. Blocks that
   * belong to other clips, and user-authored blocks, are always kept.
   */
  replaceExisting?: boolean;
}

export interface ApplyAutoZoomResult {
  project: Project;
  /** Number of blocks appended in this call. */
  added: number;
}

/**
 * Block ids are namespaced by clip id so two clips from the same recording can coexist in
 * `Project.zooms` and `replaceExisting` can target exactly one clip. The length prefix keeps the
 * namespace unambiguous when one clip id is a prefix of another.
 */
function blockPrefix(clipId: string): string {
  return `zoom-${clipId.length}-${clipId}-`;
}

function blockId(clipId: string, index: number): string {
  return `${blockPrefix(clipId)}${index}`;
}

function resolveSpotlight(option: AutoZoomSpotlightOption | undefined): ZoomSpotlight | undefined {
  if (option === undefined) return undefined;
  if (option === false) return { ...DEFAULT_SPOTLIGHT, enabled: false };
  if (option === true) return { ...DEFAULT_SPOTLIGHT };
  return {
    enabled: option.enabled ?? true,
    dim: clamp01(option.dim ?? DEFAULT_SPOTLIGHT.dim),
    radius: clamp(option.radius ?? DEFAULT_SPOTLIGHT.radius, 0, 1),
    feather: clamp01(option.feather ?? DEFAULT_SPOTLIGHT.feather),
  };
}

function sameSpotlight(a: ZoomSpotlight | undefined, b: ZoomSpotlight | undefined): boolean {
  if (!a || !b) return a === b;
  return (
    a.enabled === b.enabled && a.dim === b.dim && a.radius === b.radius && a.feather === b.feather
  );
}

/** Compare authored block values, ignoring `id` (which is only a key). */
function sameBlock(a: ZoomSegment, b: ZoomSegment): boolean {
  return (
    a.start === b.start &&
    a.end === b.end &&
    a.scale === b.scale &&
    a.focus.mode === b.focus.mode &&
    a.focus.x === b.focus.x &&
    a.focus.y === b.focus.y &&
    a.ease === b.ease &&
    a.rampIn === b.rampIn &&
    a.rampOut === b.rampOut &&
    a.clicks === b.clicks &&
    a.focusWidth === b.focusWidth &&
    a.focusHeight === b.focusHeight &&
    sameSpotlight(a.spotlight, b.spotlight)
  );
}

function uniqueId(base: string, taken: ReadonlySet<string>): string {
  if (!taken.has(base)) return base;
  let suffix = 2;
  while (taken.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Build zoom blocks in recording time and remap them onto a clip's timeline window.
 *
 * - Offset is `clip.start - clip.sourceIn`, so trims and later clip positions line up.
 * - Blocks fully before `clip.start` or at/after `clip.start + clip.duration` are dropped.
 * - Partially visible blocks are clamped to the window.
 * - Output is sorted by start; `focus`, `spotlight`, `ease` and `clicks` are preserved.
 *
 * Returns an empty array when the telemetry has no clicks or the clip is not visible.
 */
export function zoomSegmentsForClip(
  clip: Clip,
  telemetry: TelemetryTrack,
  options: ApplyAutoZoomOptions = {},
): ZoomSegment[] {
  const duration = clip.duration;
  const windowStart = clip.start;
  const windowEnd = clip.start + duration;
  if (
    !Number.isFinite(windowStart) ||
    !Number.isFinite(duration) ||
    duration <= 0 ||
    !Number.isFinite(windowEnd)
  ) {
    return [];
  }

  const sourceIn = Number.isFinite(clip.sourceIn) ? clip.sourceIn : 0;
  const offset = windowStart - sourceIn;
  const spotlight = resolveSpotlight(options.spotlight);
  const segments = buildZoomSegments(telemetry, options);
  const result: ZoomSegment[] = [];

  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    if (!segment) continue;
    const start = segment.start + offset;
    const end = segment.end + offset;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const visibleStart = Math.max(start, windowStart);
    const visibleEnd = Math.min(end, windowEnd);
    if (visibleEnd <= visibleStart) continue;
    // Keep the camera envelope aligned to the original click time when a clip trims into a
    // block: the visible portion of the ramp is all that remains.
    const trimmedStart = visibleStart - start;
    const trimmedEnd = end - visibleEnd;
    const rampIn =
      segment.rampIn === undefined ? undefined : Math.max(0, segment.rampIn - trimmedStart);
    const rampOut =
      segment.rampOut === undefined ? undefined : Math.max(0, segment.rampOut - trimmedEnd);
    result.push({
      ...segment,
      id: blockId(clip.id, index),
      start: visibleStart,
      end: visibleEnd,
      focus: { ...segment.focus },
      spotlight: spotlight ?? (segment.spotlight ? { ...segment.spotlight } : undefined),
      ease: options.ease ?? segment.ease ?? 'spring',
      ...(rampIn === undefined ? {} : { rampIn }),
      ...(rampOut === undefined ? {} : { rampOut }),
    });
  }

  result.sort((a, b) => a.start - b.start || a.end - b.end);
  return result;
}

function removeClipBlocks(blocks: readonly ZoomSegment[], clipId: string): ZoomSegment[] {
  const prefix = blockPrefix(clipId);
  return blocks.filter((block) => !block.id.startsWith(prefix));
}

/**
 * Generate auto-zoom for one clip and return a new project with the blocks appended, or with
 * this clip's previous auto blocks replaced when `options.replaceExisting` is set. Blocks that
 * already exist with the same values (ignoring id) are not added twice; user-authored blocks are
 * never modified. The input project is not mutated.
 *
 * Throws a readable error when `clipId` is missing so callers can surface it instead of silently
 * adding nothing.
 */
export function applyAutoZoomToProject(
  project: Project,
  clipId: string,
  telemetry: TelemetryTrack,
  options: ApplyAutoZoomOptions = {},
): ApplyAutoZoomResult {
  const clip = findClip(project, clipId);
  if (!clip) throw new Error(`Auto-zoom: unknown clip "${clipId}".`);

  const generated = zoomSegmentsForClip(clip, telemetry, options);
  const existing = project.zooms ?? [];
  const kept = options.replaceExisting ? removeClipBlocks(existing, clipId) : [...existing];
  const removed = kept.length !== existing.length;
  const taken = new Set(kept.map((block) => block.id));
  const added: ZoomSegment[] = [];

  for (const segment of generated) {
    if (kept.some((block) => sameBlock(block, segment))) continue;
    const block: ZoomSegment = { ...segment, id: uniqueId(segment.id, taken) };
    taken.add(block.id);
    kept.push(block);
    added.push(block);
  }

  if (added.length === 0 && !removed) return { project, added: 0 };
  kept.sort((a, b) => a.start - b.start);
  return { project: { ...project, zooms: kept }, added: added.length };
}
