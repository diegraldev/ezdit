import type { Clip, Project, Track } from '@/state/schema';
import { formatRulerTime } from './timecode';

export const TIMELINE_TOOLBAR_HEIGHT = 36;
/** The shell's default timeline panel height (phase 3 owns the panel). */
export const DEFAULT_TIMELINE_HEIGHT = 304;
export const RULER_HEIGHT = 28;
export const TRACK_HEIGHT = { video: 48, audio: 38 } as const;
export const LABEL_WIDTH = 176;
export const EFFECTS_LANE_HEIGHT = 28;
export const TOP_STRIP_HEIGHT = 20;
export const DIVIDER_HEIGHT = 18;
export const BOTTOM_STRIP_HEIGHT = 18;
export const CAPTIONS_LANE_HEIGHT = 30;
/** Collapsed effects/captions lanes keep a 24px add affordance. */
export const ADD_STRIP_HEIGHT = 24;

/** Below this viewport height the timeline drops to compact density. */
export const COMPACT_VIEWPORT_HEIGHT = 860;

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
export function buildTicks(
  duration: number,
  pixelsPerSecond: number,
  range?: TimeRange,
): RulerTick[] {
  const safeDuration = Math.max(0, duration);
  const major = majorTickInterval(pixelsPerSecond);
  const minor = major / 5;
  const fractionDigits = major < 1 ? 1 : 0;
  const ticks: RulerTick[] = [];
  const lastTime = safeDuration + major;
  const maxTicks = 5000;
  // Only build the visible window (plus one tick of overscan) when a range is
  // supplied: a long project at maximum zoom would otherwise create thousands
  // of DOM nodes that never reach the screen.
  const firstTime = range ? Math.max(0, range.start - minor) : 0;
  const endTime = range ? Math.min(lastTime, range.end + minor) : lastTime;
  const firstIndex = Math.max(0, Math.floor(firstTime / minor - 1e-9));
  for (let index = firstIndex; index * minor <= endTime + 1e-9; index += 1) {
    if (ticks.length >= maxTicks) break;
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

export type TimelineDensityName = 'normal' | 'compact';

export interface TimelineDensity {
  name: TimelineDensityName;
  trackHeight: { readonly video: number; readonly audio: number };
  effectsLane: number;
  topStrip: number;
  divider: number;
  bottomStrip: number;
  captionsLane: number;
  addStrip: number;
}

export const TIMELINE_DENSITY: Record<TimelineDensityName, TimelineDensity> = {
  normal: {
    name: 'normal',
    trackHeight: TRACK_HEIGHT,
    effectsLane: EFFECTS_LANE_HEIGHT,
    topStrip: TOP_STRIP_HEIGHT,
    divider: DIVIDER_HEIGHT,
    bottomStrip: BOTTOM_STRIP_HEIGHT,
    captionsLane: CAPTIONS_LANE_HEIGHT,
    addStrip: ADD_STRIP_HEIGHT,
  },
  compact: {
    name: 'compact',
    trackHeight: { video: 42, audio: 34 },
    effectsLane: EFFECTS_LANE_HEIGHT,
    topStrip: 18,
    divider: DIVIDER_HEIGHT,
    bottomStrip: 16,
    captionsLane: CAPTIONS_LANE_HEIGHT,
    addStrip: ADD_STRIP_HEIGHT,
  },
};

/** Normal above 860px of viewport height, compact below it. */
export function timelineDensity(viewportHeight: number): TimelineDensityName {
  if (!Number.isFinite(viewportHeight)) return 'normal';
  return viewportHeight < COMPACT_VIEWPORT_HEIGHT ? 'compact' : 'normal';
}

export function densityMetrics(name: TimelineDensityName = 'normal'): TimelineDensity {
  return TIMELINE_DENSITY[name];
}

/** Sequence height left after the toolbar and ruler for a timeline panel. */
export function timelineVisibleSequenceHeight(panelHeight: number): number {
  return Math.max(0, panelHeight - TIMELINE_TOOLBAR_HEIGHT - RULER_HEIGHT);
}

/** The timeline panel's default bounds in the shell. */
export const TIMELINE_PANEL_MIN = 240;
export const TIMELINE_PANEL_MAX = 480;
/** A hairline of breathing room under the last lane. */
const TIMELINE_PANEL_GUTTER = 2;
/** Height the stage keeps on short viewports when the timeline wants more room. */
const TIMELINE_STAGE_RESERVE = 260;

/**
 * Panel height that shows every default lane without a vertical scrollbar:
 * toolbar + ruler + the stacked tracks and their add strips. Long projects still
 * scroll once they pass the panel maximum, and the shell caps the panel so the
 * stage keeps working space on short screens.
 */
export function defaultTimelinePanelHeight(
  tracks: Track[],
  density: TimelineDensityName = 'normal',
  visibility: TimelineLaneVisibility = {},
  viewportHeight = 900,
): number {
  const content =
    TIMELINE_TOOLBAR_HEIGHT +
    RULER_HEIGHT +
    layoutTracks(tracks, density, visibility).totalHeight +
    TIMELINE_PANEL_GUTTER;
  const safeViewport = Number.isFinite(viewportHeight) ? viewportHeight : 900;
  const stageFloor = Math.max(TIMELINE_PANEL_MIN, safeViewport - TIMELINE_STAGE_RESERVE);
  return Math.round(
    Math.min(TIMELINE_PANEL_MAX, stageFloor, Math.max(TIMELINE_PANEL_MIN, content)),
  );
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
  effectsCollapsed: boolean;
  videoStripTop: number;
  videoTop: number;
  videoHeight: number;
  dividerTop: number;
  audioTop: number;
  audioHeight: number;
  bottomTop: number;
  captionsTop: number;
  captionsHeight: number;
  captionsCollapsed: boolean;
  totalHeight: number;
}

/** Empty lanes collapse to their add strip instead of disappearing. */
export interface TimelineLaneVisibility {
  effects?: boolean;
  captions?: boolean;
}

/**
 * Stack the timeline: effects lane on top, an add-video strip, video tracks
 * growing upward from the divider, the audio divider, audio tracks growing
 * downward, an add-audio strip, then the captions lane. Empty effects and
 * captions lanes collapse to a 24px add strip so the default project fits.
 */
export function layoutTracks(
  tracks: Track[],
  density: TimelineDensityName = 'normal',
  visibility: TimelineLaneVisibility = {},
): TrackLayout {
  const metrics = densityMetrics(density);
  const rows: TrackLayoutRow[] = [];
  let y = 0;
  const effectsTop = y;
  const effectsCollapsed = visibility.effects === false;
  const effectsHeight = effectsCollapsed ? metrics.addStrip : metrics.effectsLane;
  y += effectsHeight;
  const videoStripTop = y;
  y += metrics.topStrip;
  const videoTop = y;
  for (const track of tracks) {
    if (track.kind !== 'video') continue;
    rows.push({ trackId: track.id, kind: track.kind, top: y, height: metrics.trackHeight.video });
    y += metrics.trackHeight.video;
  }
  const videoHeight = y - videoTop;
  const dividerTop = y;
  y += metrics.divider;
  const audioTop = y;
  for (const track of tracks) {
    if (track.kind !== 'audio') continue;
    rows.push({ trackId: track.id, kind: track.kind, top: y, height: metrics.trackHeight.audio });
    y += metrics.trackHeight.audio;
  }
  const audioHeight = y - audioTop;
  const bottomTop = y;
  y += metrics.bottomStrip;
  const captionsTop = y;
  const captionsCollapsed = visibility.captions === false;
  const captionsHeight = captionsCollapsed ? metrics.addStrip : metrics.captionsLane;
  y += captionsHeight;
  return {
    rows,
    effectsTop,
    effectsHeight,
    effectsCollapsed,
    videoStripTop,
    videoTop,
    videoHeight,
    dividerTop,
    audioTop,
    audioHeight,
    bottomTop,
    captionsTop,
    captionsHeight,
    captionsCollapsed,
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

export type SnapKind = 'playhead' | 'clip-start' | 'clip-end' | 'timeline-start' | 'grid';

export interface SnapTarget {
  time: number;
  kind: SnapKind;
  clipId?: string;
}

export interface SnapResult {
  time: number;
  target: SnapTarget | null;
}

/** Nearest line of the background grid, or `null` when the grid is disabled. */
export function nearestGridTime(time: number, gridStep: number): number | null {
  if (!Number.isFinite(time) || !Number.isFinite(gridStep) || gridStep <= 0) return null;
  return Math.max(0, Math.round(time / gridStep) * gridStep);
}

/** Snap a single time to the closest target inside `threshold` seconds. */
export function snapTime(
  time: number,
  targets: SnapTarget[],
  threshold: number,
  gridStep?: number,
): SnapResult {
  let best: SnapTarget | null = null;
  let bestDelta = threshold;
  const grid = gridStep === undefined ? null : nearestGridTime(time, gridStep);
  if (grid !== null && Math.abs(time - grid) <= bestDelta) {
    bestDelta = Math.abs(time - grid);
    best = { time: grid, kind: 'grid' };
  }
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
  gridStep?: number,
): MoveSnapResult {
  let bestStart = start;
  let bestGuide: number | null = null;
  let bestTarget: SnapTarget | null = null;
  let bestDelta = threshold;

  const consider = (candidateStart: number, guide: number, target: SnapTarget): void => {
    const delta = Math.abs(candidateStart - start);
    if (delta > bestDelta) return;
    bestDelta = delta;
    bestStart = candidateStart;
    bestGuide = guide;
    bestTarget = target;
  };

  if (gridStep !== undefined) {
    const gridStart = nearestGridTime(start, gridStep);
    if (gridStart !== null) consider(gridStart, gridStart, { time: gridStart, kind: 'grid' });
    const gridEnd = nearestGridTime(start + duration, gridStep);
    if (gridEnd !== null) {
      consider(gridEnd - duration, gridEnd, { time: gridEnd, kind: 'grid' });
    }
  }

  for (const target of targets) {
    const startDelta = Math.abs(start - target.time);
    if (startDelta <= bestDelta) consider(target.time, target.time, target);
    const endDelta = Math.abs(start + duration - target.time);
    if (endDelta <= bestDelta) consider(target.time - duration, target.time, target);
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

/** Snap the edge of a trim gesture, including the optional background grid. */
export function snapEdge(
  time: number,
  targets: SnapTarget[],
  threshold: number,
  gridStep?: number,
): SnapResult {
  return snapTime(time, targets, threshold, gridStep);
}

export interface TimeSegment {
  id: string;
  start: number;
  end: number;
}

/**
 * Hit test for lane blocks (zooms, captions). Later entries win so the block
 * painted on top is the one that receives the gesture. The end is exclusive,
 * which keeps two touching blocks from both matching the same frame.
 */
export function hitTestSegment(segments: readonly TimeSegment[], time: number): string | null {
  if (!Number.isFinite(time)) return null;
  for (let index = segments.length - 1; index >= 0; index -= 1) {
    const segment = segments[index];
    if (!segment) continue;
    if (time >= segment.start && time < segment.end) return segment.id;
  }
  return null;
}

/** Same as `hitTestSegment`, with the x offset inside the lane in CSS pixels. */
export function hitTestSegmentAtX(
  segments: readonly TimeSegment[],
  x: number,
  pixelsPerSecond: number,
): string | null {
  return hitTestSegment(segments, xToTime(x, pixelsPerSecond));
}

export interface ViewportSample {
  scrollLeft: number;
  scrollTop: number;
  width: number;
  height: number;
}

/**
 * Whether the rendered viewport window needs to move. Scroll events fire every
 * frame; the timeline keeps an overscan band and only re-renders once the
 * content has moved far enough to expose it, so scrolling never re-renders at
 * 60 Hz.
 */
export function viewportNeedsRefresh(
  previous: ViewportSample,
  next: ViewportSample,
  threshold = 160,
): boolean {
  return (
    previous.width !== next.width ||
    previous.height !== next.height ||
    Math.abs(previous.scrollLeft - next.scrollLeft) >= threshold ||
    Math.abs(previous.scrollTop - next.scrollTop) >= threshold
  );
}

export interface CrossfadeMark {
  leftClipId: string;
  rightClipId: string;
  /** Centre of the seam on the timeline, seconds. */
  time: number;
  /** Existing crossfade overlap, 0 when the clips merely touch. */
  crossfade: number;
}

/**
 * Adjacent clips that touch (or overlap via `clip.crossfade`) form a crossfade
 * seam. The returned time is the middle of the overlap.
 */
export function findCrossfades(clips: Clip[], tolerance = CROSSFADE_EPSILON): CrossfadeMark[] {
  const sorted = [...clips].sort((a, b) => a.start - b.start);
  const marks: CrossfadeMark[] = [];
  for (let index = 1; index < sorted.length; index += 1) {
    const previous = sorted[index - 1];
    const next = sorted[index];
    if (!previous || !next) continue;
    const crossfade = next.crossfade ?? 0;
    const boundary = previous.start + previous.duration;
    if (crossfade > 0) {
      marks.push({
        leftClipId: previous.id,
        rightClipId: next.id,
        time: next.start + crossfade / 2,
        crossfade,
      });
      continue;
    }
    if (Math.abs(boundary - next.start) <= tolerance) {
      marks.push({
        leftClipId: previous.id,
        rightClipId: next.id,
        time: boundary,
        crossfade: 0,
      });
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
  // `count` may come from a measured pixel width, so keep it finite before
  // allocating the result array.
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

/**
 * WS-2 waveforms are interleaved min/max pairs in -1..1; the canvas draws a
 * single symmetric amplitude per bucket. Returns normalised 0..1 values.
 */
export function peaksFromMinMax(peaks: ArrayLike<number>): number[] {
  const result: number[] = [];
  for (let index = 0; index + 1 < peaks.length; index += 2) {
    const min = peaks[index] ?? 0;
    const max = peaks[index + 1] ?? 0;
    result.push(Math.min(1, Math.max(Math.abs(min), Math.abs(max))));
  }
  return result;
}
