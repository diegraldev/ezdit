import type { Clip, Project, Track } from '@/state/schema';
import { formatRulerTime } from './timecode';

export const RULER_HEIGHT = 32;
export const TRACK_HEIGHT = { video: 78, audio: 58 } as const;
export const LABEL_WIDTH = 196;
export const EFFECTS_LANE_HEIGHT = 34;
export const TOP_STRIP_HEIGHT = 28;
export const DIVIDER_HEIGHT = 30;
export const BOTTOM_STRIP_HEIGHT = 28;
export const CAPTIONS_LANE_HEIGHT = 36;

export const MIN_CLIP_DURATION = 0.1;
export const MIN_PIXELS_PER_SECOND = 8;
export const MAX_PIXELS_PER_SECOND = 480;
export const DEFAULT_PIXELS_PER_SECOND = 70;
export const SNAP_THRESHOLD_PX = 8;

/** How close two clip edges must be to count as a crossfade candidate. */
export const CROSSFADE_EPSILON = 0.03;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function clampPixelsPerSecond(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_PIXELS_PER_SECOND;
  return clamp(value, MIN_PIXELS_PER_SECOND, MAX_PIXELS_PER_SECOND);
}

export function timeToX(time: number, pixelsPerSecond: number): number {
  return Math.max(0, time * pixelsPerSecond);
}

export function xToTime(x: number, pixelsPerSecond: number): number {
  return Math.max(0, x / pixelsPerSecond);
}

const TICK_STEPS = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600];

/** Smallest "nice" interval whose major ticks are at least `minSpacingPx` apart. */
export function majorTickInterval(pixelsPerSecond: number, minSpacingPx = 78): number {
  for (const step of TICK_STEPS) {
    if (step * pixelsPerSecond >= minSpacingPx) return step;
  }
  return TICK_STEPS.at(-1) ?? 600;
}

export function tickInterval(pixelsPerSecond: number): number {
  return majorTickInterval(pixelsPerSecond);
}

export interface RulerTick {
  time: number;
  major: boolean;
  label?: string;
}

function roundTime(time: number): number {
  return Math.round(time * 1000) / 1000;
}

/**
 * Major ticks carry a label, minor ticks are the four subdivisions in between.
 * The last tick always extends past `duration` so the ruler never ends abruptly.
 */
export function buildTicks(duration: number, pixelsPerSecond: number): RulerTick[] {
  const safeDuration = Math.max(0, duration);
  const major = majorTickInterval(pixelsPerSecond);
  const minor = major / 5;
  const fractionDigits = major < 1 ? 1 : 0;
  const ticks: RulerTick[] = [];
  const lastTime = safeDuration + major;
  const maxTicks = 5000;
  for (let index = 0; index * minor <= lastTime && index < maxTicks; index += 1) {
    const time = roundTime(index * minor);
    const isMajor = index % 5 === 0;
    ticks.push({
      time,
      major: isMajor,
      label: isMajor ? formatRulerTime(time, fractionDigits) : undefined,
    });
  }
  return ticks;
}

export function timelineWidth(duration: number, pixelsPerSecond: number): number {
  return Math.max(timeToX(duration, pixelsPerSecond) + 240, 640);
}

export interface TimeRange {
  start: number;
  end: number;
}

/**
 * Time window currently on screen, expanded by `overscanPx` on both sides.
 * A zero-width viewport (first paint) renders everything.
 */
export function visibleTimeRange(
  scrollLeft: number,
  viewportWidth: number,
  pixelsPerSecond: number,
  labelWidth = LABEL_WIDTH,
  overscanPx = 280,
): TimeRange {
  if (viewportWidth <= 0) return { start: 0, end: Number.POSITIVE_INFINITY };
  const left = Math.max(0, scrollLeft - labelWidth - overscanPx);
  const right = Math.max(0, scrollLeft + viewportWidth - labelWidth + overscanPx);
  return { start: left / pixelsPerSecond, end: right / pixelsPerSecond };
}

export function clipIntersectsRange(start: number, duration: number, range: TimeRange): boolean {
  return start + duration >= range.start && start <= range.end;
}

export interface TrackLayoutRow {
  trackId: string;
  kind: Track['kind'];
  top: number;
  height: number;
}

export interface TrackLayout {
  rows: TrackLayoutRow[];
  effectsTop: number;
  effectsHeight: number;
  videoStripTop: number;
  videoTop: number;
  videoHeight: number;
  dividerTop: number;
  audioTop: number;
  audioHeight: number;
  bottomTop: number;
  captionsTop: number;
  captionsHeight: number;
  totalHeight: number;
}

/**
 * Stack the timeline: effects lane on top, an add-video strip, video tracks
 * growing upward from the divider, the audio divider, audio tracks growing
 * downward, an add-audio strip, then the captions lane.
 */
export function layoutTracks(tracks: Track[]): TrackLayout {
  const rows: TrackLayoutRow[] = [];
  let y = 0;
  const effectsTop = y;
  y += EFFECTS_LANE_HEIGHT;
  const videoStripTop = y;
  y += TOP_STRIP_HEIGHT;
  const videoTop = y;
  for (const track of tracks) {
    if (track.kind !== 'video') continue;
    rows.push({ trackId: track.id, kind: track.kind, top: y, height: TRACK_HEIGHT.video });
    y += TRACK_HEIGHT.video;
  }
  const videoHeight = y - videoTop;
  const dividerTop = y;
  y += DIVIDER_HEIGHT;
  const audioTop = y;
  for (const track of tracks) {
    if (track.kind !== 'audio') continue;
    rows.push({ trackId: track.id, kind: track.kind, top: y, height: TRACK_HEIGHT.audio });
    y += TRACK_HEIGHT.audio;
  }
  const audioHeight = y - audioTop;
  const bottomTop = y;
  y += BOTTOM_STRIP_HEIGHT;
  const captionsTop = y;
  y += CAPTIONS_LANE_HEIGHT;
  return {
    rows,
    effectsTop,
    effectsHeight: EFFECTS_LANE_HEIGHT,
    videoStripTop,
    videoTop,
    videoHeight,
    dividerTop,
    audioTop,
    audioHeight,
    bottomTop,
    captionsTop,
    captionsHeight: CAPTIONS_LANE_HEIGHT,
    totalHeight: y,
  };
}

export function isRowVisible(
  top: number,
  height: number,
  viewTop: number,
  viewBottom: number,
  overscan = 260,
): boolean {
  return top - overscan < viewBottom && top + height + overscan > viewTop;
}

export type SnapKind = 'playhead' | 'clip-start' | 'clip-end' | 'timeline-start';

export interface SnapTarget {
  time: number;
  kind: SnapKind;
  clipId?: string;
}

export interface SnapResult {
  time: number;
  target: SnapTarget | null;
}

/** Snap a single time to the closest target inside `threshold` seconds. */
export function snapTime(time: number, targets: SnapTarget[], threshold: number): SnapResult {
  let best: SnapTarget | null = null;
  let bestDelta = threshold;
  for (const target of targets) {
    const delta = Math.abs(time - target.time);
    if (delta <= bestDelta) {
      bestDelta = delta;
      best = target;
    }
  }
  return best ? { time: best.time, target: best } : { time, target: null };
}

export interface MoveSnapResult {
  start: number;
  guide: number | null;
  target: SnapTarget | null;
}

/**
 * Snap a moving clip so either its start or its end lands on a target.
 * The smallest correction wins; the returned guide is the target line.
 */
export function snapMove(
  start: number,
  duration: number,
  targets: SnapTarget[],
  threshold: number,
): MoveSnapResult {
  let bestStart = start;
  let bestGuide: number | null = null;
  let bestTarget: SnapTarget | null = null;
  let bestDelta = threshold;
  for (const target of targets) {
    const startDelta = Math.abs(start - target.time);
    if (startDelta <= bestDelta) {
      bestDelta = startDelta;
      bestStart = target.time;
      bestGuide = target.time;
      bestTarget = target;
    }
    const endDelta = Math.abs(start + duration - target.time);
    if (endDelta <= bestDelta) {
      bestDelta = endDelta;
      bestStart = target.time - duration;
      bestGuide = target.time;
      bestTarget = target;
    }
  }
  const clampedStart = Math.max(0, bestStart);
  return {
    start: clampedStart,
    guide: bestGuide !== null && Math.abs(clampedStart - bestStart) < 1e-9 ? bestGuide : null,
    target: bestTarget,
  };
}

export function collectSnapTargets(
  project: Project,
  excludeClipIds: ReadonlySet<string>,
  playheadTime: number,
): SnapTarget[] {
  const targets: SnapTarget[] = [{ time: 0, kind: 'timeline-start' }];
  if (Number.isFinite(playheadTime) && playheadTime >= 0) {
    targets.push({ time: playheadTime, kind: 'playhead' });
  }
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (excludeClipIds.has(clip.id)) continue;
      targets.push({ time: clip.start, kind: 'clip-start', clipId: clip.id });
      targets.push({
        time: clip.start + clip.duration,
        kind: 'clip-end',
        clipId: clip.id,
      });
    }
  }
  targets.sort((a, b) => a.time - b.time);
  return targets;
}

/** Snap the edge of a trim gesture. */
export function snapEdge(time: number, targets: SnapTarget[], threshold: number): SnapResult {
  return snapTime(time, targets, threshold);
}

export interface CrossfadeMark {
  leftClipId: string;
  rightClipId: string;
  time: number;
}

/** Adjacent clips that touch (or overlap slightly) form a crossfade seam. */
export function findCrossfades(clips: Clip[], tolerance = CROSSFADE_EPSILON): CrossfadeMark[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const marks: CrossfadeMark[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const next = sorted[index];
    if (!previous || !next) continue;
    const boundary = previous.start + previous.duration;
    if (Math.abs(boundary - next.start) <= tolerance) {
      marks.push({ leftClipId: previous.id, rightClipId: next.id, time: boundary });
    }
  }
  return marks;
}

/**
 * New scrollLeft that keeps the time under `cursorOffsetPx` visually fixed
 * while the zoom changes.
 */
export function anchoredScrollLeft(
  timeAtCursor: number,
  nextPixelsPerSecond: number,
  cursorOffsetPx: number,
  labelWidth = LABEL_WIDTH,
): number {
  return Math.max(0, timeAtCursor * nextPixelsPerSecond + labelWidth - cursorOffsetPx);
}

export function timeAtCursor(
  scrollLeft: number,
  cursorOffsetPx: number,
  pixelsPerSecond: number,
  labelWidth = LABEL_WIDTH,
): number {
  return Math.max(0, (scrollLeft + cursorOffsetPx - labelWidth) / pixelsPerSecond);
}

/** Fade lengths may not overlap: `fadeIn + fadeOut <= duration`. */
export function clampFade(value: number, duration: number, otherFade = 0): number {
  if (!Number.isFinite(value)) return 0;
  const limit = Math.max(0, duration - Math.max(0, otherFade));
  return Math.min(Math.max(value, 0), limit);
}

/**
 * Deterministic fallback peaks for clips whose media engine has not provided
 * waveform data yet. Stable across renders and zoom levels.
 */
export function syntheticPeaks(seedKey: string, count: number): number[] {
  const safeCount = Math.max(1, Math.floor(count));
  let seed = 2166136261;
  for (let index = 0; index < seedKey.length; index += 1) {
    seed = (seed ^ seedKey.charCodeAt(index)) >>> 0;
    seed = Math.imul(seed, 16777619) >>> 0;
  }
  const peaks: number[] = [];
  for (let index = 0; index < safeCount; index += 1) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = ((seed >>> 8) & 255) / 255;
    const phase = index / safeCount;
    const envelope =
      0.12 + 0.72 * Math.abs(Math.sin(phase * Math.PI * 7 + 0.4)) * (0.6 + 0.4 * noise);
    const transient = noise > 0.86 ? 0.22 : 0;
    peaks.push(Math.min(1, envelope + transient));
  }
  return peaks;
}
