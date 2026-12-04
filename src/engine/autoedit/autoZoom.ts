/**
 * Auto-zoom planner, ported from the best parts of OpenScreen and Cap.
 *
 * Clicks are grouped into shots (3 s gap, bbox must fit at a depth with margin) and each shot
 * becomes an editable `ZoomSegment` on the Effects lane. `cameraAt` turns any (possibly
 * user-edited) segment list into the camera at one instant, so preview, export, thumbnails and
 * scrubbing all agree. Close shots are chained with a pan instead of a zoom-out.
 */

import type { MouseButton, TelemetryTrack } from '../telemetry/types';
import type { CursorPath } from './cursor';
import { buildCursorPath, sampleCursor } from './cursor';
import { clamp, clamp01, lastIndexAtOrBefore, lerp, logLerp, smoothstep } from './motion';
import type {
  Bounds,
  CameraKeyframe,
  CameraPose,
  CameraState,
  CursorSample,
  ZoomEase,
  ZoomPlan,
  ZoomSegment,
} from './types';

export interface AutoZoomOptions {
  /** Maximum gap between clicks in one shot, seconds. */
  clusterGap?: number;
  /** Fraction of the zoomed viewport reserved as breathing room. */
  margin?: number;
  /** Smallest automatic zoom. */
  minScale?: number;
  /** Middle automatic zoom. */
  midScale?: number;
  /** Deepest automatic zoom. */
  maxScale?: number;
  /**
   * Lead-in before the first click, seconds. The camera reaches full zoom exactly at the first
   * click, so the zoom never lands after the action. Default 1 s.
   */
  leadIn?: number;
  /**
   * Tail after the last click, seconds. It is also the ramp back to 1x, so the block ends one
   * tail after the last click. Default 1 s.
   */
  tail?: number;
  /** Extra time at full scale for very short clusters, seconds. Default 0. */
  minHold?: number;
  /** Minimum wide shot between two zooms before they are merged into a pan. */
  wideGap?: number;
  /** Clicks this close to an explicit recording end are ignored (Stop button). */
  stopGuard?: number;
  /** A press that moves farther than this is a drag, not a click. */
  dragDistance?: number;
  /** A press held longer than this is not a click. */
  pressDuration?: number;
  /** Buttons that count as zoom triggers. */
  buttons?: MouseButton[];
  /** Recording duration. When set, trailing Stop-button clicks are dropped. */
  endTime?: number;

  // Camera sampling
  /** Camera keyframes per second. */
  sampleRate?: number;
  /** Extra keyframes before the first zoom / after the last one. */
  preRoll?: number;
  postRoll?: number;
}

interface RawClick {
  t: number;
  x: number;
  y: number;
  button: MouseButton;
}

interface ClickShot {
  clicks: RawClick[];
  bounds: Bounds;
}

interface PointBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DEFAULT_BUTTONS: MouseButton[] = ['left', 'right'];

function finite(value: number): boolean {
  return Number.isFinite(value);
}

/** Last telemetry timestamp, or an explicit recording duration. */
export function trackDuration(track: TelemetryTrack, endTime?: number): number {
  if (endTime !== undefined && finite(endTime)) return Math.max(0, endTime);
  let end = 0;
  for (const event of track.events) {
    if (finite(event.t) && event.t > end) end = event.t;
  }
  return end;
}

function pointBounds(x: number, y: number): PointBounds {
  return { x, y, w: 0, h: 0 };
}

function unionBounds(a: Bounds, b: PointBounds): Bounds {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.w, b.x + b.w);
  const bottom = Math.max(a.y + a.h, b.y + b.h);
  return { x, y, w: right - x, h: bottom - y };
}

function boundsOf(clicks: readonly RawClick[]): Bounds {
  const first = clicks[0];
  if (!first) return { x: 0.5, y: 0.5, w: 0, h: 0 };
  let bounds: Bounds = { x: first.x, y: first.y, w: 0, h: 0 };
  for (let index = 1; index < clicks.length; index += 1) {
    const click = clicks[index];
    if (!click) continue;
    bounds = unionBounds(bounds, pointBounds(click.x, click.y));
  }
  return bounds;
}

function fitsAt(bounds: Bounds, scale: number, margin: number): boolean {
  const usable = (1 / Math.max(1, scale)) * (1 - clamp01(margin));
  return bounds.w <= usable && bounds.h <= usable;
}

function pickScale(bounds: Bounds, options: RequiredScaleOptions): number {
  const depths = [options.maxScale, options.midScale, options.minScale]
    .filter((scale, index, all) => finite(scale) && scale >= 1 && all.indexOf(scale) === index)
    .sort((a, b) => b - a);
  for (const depth of depths) {
    if (fitsAt(bounds, depth, options.margin)) return depth;
  }
  return Math.max(1, options.minScale);
}

interface RequiredScaleOptions {
  minScale: number;
  midScale: number;
  maxScale: number;
  margin: number;
}

function clampCenter(x: number, y: number, scale: number): { cx: number; cy: number } {
  const half = Math.min(0.5, 0.5 / Math.max(1, scale));
  return {
    cx: clamp(finite(x) ? x : 0.5, half, 1 - half),
    cy: clamp(finite(y) ? y : 0.5, half, 1 - half),
  };
}

function isInHud(track: TelemetryTrack, t: number, x: number, y: number): boolean {
  const rects = track.hudRects;
  if (!rects || rects.length === 0) return false;
  let candidate: (typeof rects)[number] | undefined;
  for (const rect of rects) {
    if (!finite(rect.t) || rect.t > t + 0.35) break;
    candidate = rect;
  }
  if (!candidate) return false;
  const padding = 0.005;
  return (
    x >= candidate.x - padding &&
    x <= candidate.x + candidate.w + padding &&
    y >= candidate.y - padding &&
    y <= candidate.y + candidate.h + padding
  );
}

function extractClicks(track: TelemetryTrack, options: AutoZoomOptions): RawClick[] {
  const endTime = trackDuration(track, options.endTime);
  // Without an explicit duration, a trailing click is a real click, not a Stop press.
  const stopAt =
    options.endTime !== undefined
      ? endTime - Math.max(0, options.stopGuard ?? 1)
      : Number.POSITIVE_INFINITY;
  const allowed = new Set(options.buttons ?? DEFAULT_BUTTONS);
  const pressDuration = Math.max(0.05, options.pressDuration ?? 0.6);
  const dragDistance = Math.max(0, options.dragDistance ?? 0.02);
  const pending = new Map<MouseButton, RawClick>();
  const clicks: RawClick[] = [];

  for (const event of track.events) {
    if (event.kind === 'down') {
      if (!allowed.has(event.button)) continue;
      if (!finite(event.t) || !finite(event.x) || !finite(event.y)) continue;
      pending.set(event.button, { t: event.t, x: event.x, y: event.y, button: event.button });
    } else if (event.kind === 'up') {
      const press = pending.get(event.button);
      if (!press) continue;
      pending.delete(event.button);
      const held = event.t - press.t;
      const moved = Math.hypot(event.x - press.x, event.y - press.y);
      if (held > pressDuration || moved > dragDistance) continue;
      if (press.t > stopAt) continue;
      if (isInHud(track, press.t, press.x, press.y)) continue;
      clicks.push(press);
    }
  }

  clicks.sort((a, b) => a.t - b.t);

  // Fold double clicks into one shot: two presses at the same place in <350 ms.
  const deduped: RawClick[] = [];
  for (const click of clicks) {
    const previous = deduped.at(-1);
    if (previous) {
      const gap = click.t - previous.t;
      const moved = Math.hypot(click.x - previous.x, click.y - previous.y);
      if (gap < 0.35 && moved < 0.02) continue;
    }
    deduped.push(click);
  }
  return deduped;
}

function clusterClicks(
  clicks: readonly RawClick[],
  clusterGap: number,
  minScale: number,
  margin: number,
): ClickShot[] {
  const shots: ClickShot[] = [];
  for (const click of clicks) {
    const current = shots.at(-1);
    const last = current?.clicks.at(-1);
    if (!current || !last || click.t - last.t > clusterGap) {
      shots.push({ clicks: [click], bounds: boundsOf([click]) });
      continue;
    }
    const union = unionBounds(current.bounds, pointBounds(click.x, click.y));
    if (fitsAt(union, minScale, margin)) {
      current.clicks.push(click);
      current.bounds = union;
    } else {
      shots.push({ clicks: [click], bounds: boundsOf([click]) });
    }
  }
  return shots;
}

function segmentFromShot(
  shot: ClickShot,
  index: number,
  options: RequiredScaleOptions & AutoZoomOptions,
): ZoomSegment {
  const first = shot.clicks[0];
  const last = shot.clicks[shot.clicks.length - 1];
  if (!first || !last) {
    return {
      id: `zoom-${index}`,
      start: 0,
      end: 0,
      scale: 1,
      focus: { mode: 'auto', x: 0.5, y: 0.5 },
      ease: 'spring',
      focusWidth: 0,
      focusHeight: 0,
      clicks: 0,
    };
  }

  const scale = pickScale(shot.bounds, options);
  const leadIn = Math.max(0, options.leadIn ?? 1);
  const tail = Math.max(0.05, options.tail ?? 1);
  const minHold = Math.max(0, options.minHold ?? 0);
  const start = Math.max(0, first.t - leadIn);
  // Reach full scale exactly at the first click, even when the clip starts near 0.
  const rampIn = Math.max(0, first.t - start);
  const holdEnd = Math.max(last.t, first.t + minHold);
  const end = holdEnd + tail;
  const rampOut = tail;
  const center = clampCenter(
    shot.bounds.x + shot.bounds.w / 2,
    shot.bounds.y + shot.bounds.h / 2,
    scale,
  );

  return {
    id: `zoom-${index}`,
    start,
    end,
    scale,
    focus: { mode: 'auto', x: center.cx, y: center.cy },
    spotlight: { enabled: false, dim: 0.55, radius: 0.55, feather: 0.35 },
    ease: 'spring',
    rampIn,
    rampOut,
    focusWidth: shot.bounds.w,
    focusHeight: shot.bounds.h,
    clicks: shot.clicks.length,
  };
}

function mergeCloseSegments(segments: readonly ZoomSegment[], wideGap: number): ZoomSegment[] {
  const merged: ZoomSegment[] = [];
  for (const segment of segments) {
    const previous = merged.at(-1);
    if (previous && segment.start - previous.end <= wideGap) {
      const previousClicks = Math.max(1, previous.clicks ?? 0);
      const nextClicks = Math.max(1, segment.clicks ?? 0);
      const total = previousClicks + nextClicks;
      if (segment.end >= previous.end) previous.rampOut = segment.rampOut ?? previous.rampOut;
      previous.end = Math.max(previous.end, segment.end);
      previous.scale = Math.min(previous.scale, segment.scale);
      const center = clampCenter(
        (previous.focus.x * previousClicks + segment.focus.x * nextClicks) / total,
        (previous.focus.y * previousClicks + segment.focus.y * nextClicks) / total,
        previous.scale,
      );
      previous.focus = { mode: previous.focus.mode, x: center.cx, y: center.cy };
      previous.focusWidth = Math.max(previous.focusWidth ?? 0, segment.focusWidth ?? 0);
      previous.focusHeight = Math.max(previous.focusHeight ?? 0, segment.focusHeight ?? 0);
      previous.clicks = total;
    } else {
      merged.push({
        ...segment,
        focus: { ...segment.focus },
        spotlight: segment.spotlight ? { ...segment.spotlight } : undefined,
      });
    }
  }
  return merged;
}

function resolveScaleOptions(options: AutoZoomOptions): RequiredScaleOptions {
  const minScale = clamp(options.minScale ?? 1.25, 1.01, 5);
  const midScale = Math.max(minScale, options.midScale ?? 1.5);
  const maxScale = Math.max(midScale, options.maxScale ?? 1.8);
  return {
    minScale,
    midScale: Math.min(midScale, maxScale),
    maxScale,
    margin: clamp01(options.margin ?? 0.12),
  };
}

/**
 * Detect clicks, group them into shots and return editable zoom regions. No camera sampling.
 */
export function buildZoomSegments(
  track: TelemetryTrack,
  options: AutoZoomOptions = {},
): ZoomSegment[] {
  const clicks = extractClicks(track, options);
  if (clicks.length === 0) return [];
  const scales = resolveScaleOptions(options);
  const clusterGap = Math.max(0.1, options.clusterGap ?? 3);
  const shots = clusterClicks(clicks, clusterGap, scales.minScale, scales.margin);
  const segments = shots.map((shot, index) =>
    segmentFromShot(shot, index, { ...options, ...scales }),
  );
  return mergeCloseSegments(segments, Math.max(0, options.wideGap ?? 1.5));
}

const SPRING_EASE_END = 1 - 8 * Math.exp(-7);

function easeWeight(progress: number, ease: ZoomEase): number {
  const x = clamp01(progress);
  if (ease === 'linear') return x;
  if (ease === 'easeInOut') return smoothstep(x);
  // Normalized critically damped step: 1 − (1 + 7x)e^(−7x), exactly 0→1.
  const value = 1 - (1 + 7 * x) * Math.exp(-7 * x);
  return clamp01(value / SPRING_EASE_END);
}

function activeSegmentAt(segments: readonly ZoomSegment[], t: number): ZoomSegment | undefined {
  let active: ZoomSegment | undefined;
  for (const segment of segments) {
    if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) continue;
    if (t < segment.start || t >= segment.end) continue;
    const scale = Math.max(1, Number.isFinite(segment.scale) ? segment.scale : 1);
    if (scale <= 1.0001) continue;
    if (!active || scale > Math.max(1, active.scale)) active = segment;
  }
  return active;
}

export interface CameraAtOptions {
  /** Prebuilt smoothed cursor path. Pass it when sampling many frames. */
  cursorPath?: CursorPath;
  /** Reuse a cursor sample to avoid allocations. */
  cursor?: CursorSample;
  /** Reuse a camera state (including its spotlight) to avoid allocations. */
  out?: CameraState;
}

function cameraStateOf(out?: CameraState): CameraState {
  const state =
    out ??
    ({
      scale: 1,
      cx: 0.5,
      cy: 0.5,
      velocity: 0,
      spotlight: { intensity: 0, radius: 0, feather: 0 },
    } satisfies CameraState);
  state.spotlight ??= { intensity: 0, radius: 0, feather: 0 };
  return state;
}

/**
 * Evaluate the camera at one source time from an editable segment list.
 *
 * - `focus.mode: 'fixed'` keeps the viewport on `focus.x/y`.
 * - `focus.mode: 'auto'` follows the smoothed cursor, easing away from the anchor during the
 *   ramp-in so the first click is framed before the camera starts tracking.
 * - `spotlight.intensity` follows the same envelope as the zoom.
 *
 * Pass `options.cursorPath` when sampling per frame (preview/export) so the cursor path is built
 * once. Pass `options.out` for a zero-allocation read.
 */
export function cameraAt(
  segments: readonly ZoomSegment[] | undefined,
  telemetry: TelemetryTrack | undefined,
  t: number,
  options: CameraAtOptions = {},
): CameraState {
  const state = cameraStateOf(options.out);
  state.scale = 1;
  state.cx = 0.5;
  state.cy = 0.5;
  state.velocity = 0;
  state.spotlight.intensity = 0;
  state.spotlight.radius = 0;
  state.spotlight.feather = 0;
  if (!Number.isFinite(t)) return state;

  const segment = activeSegmentAt(segments ?? [], t);
  if (!segment) return state;
  const start = Math.max(0, Math.min(segment.start, segment.end));
  const end = Math.max(start, segment.end);
  const span = end - start;
  const targetScale = clamp(Number.isFinite(segment.scale) ? segment.scale : 1, 1, 8);
  if (span <= 0 || targetScale <= 1.0001) return state;

  const rampIn = clamp(
    segment.rampIn ?? Math.min(0.6 + 0.55 * Math.log(targetScale), span * 0.45),
    0,
    span,
  );
  const rampOut = clamp(segment.rampOut ?? Math.min(1, span * 0.45), 0, span);
  const inProgress = rampIn > 0 ? clamp01((t - start) / rampIn) : 1;
  const outProgress = rampOut > 0 ? clamp01((end - t) / rampOut) : 1;
  const weight = easeWeight(Math.min(inProgress, outProgress), segment.ease ?? 'spring');
  const scale = logLerp(1, targetScale, weight);

  const anchorX = Number.isFinite(segment.focus?.x) ? segment.focus.x : 0.5;
  const anchorY = Number.isFinite(segment.focus?.y) ? segment.focus.y : 0.5;
  let cx = anchorX;
  let cy = anchorY;
  let velocity = 0;
  if (segment.focus?.mode === 'auto' && telemetry) {
    const path = options.cursorPath ?? buildCursorPath(telemetry);
    if (path.count > 0 && t >= path.start) {
      const cursor = sampleCursor(path, t, options.cursor);
      // Hold the click anchor through the ramp so the focus lands on the click, then follow the
      // smoothed pointer. Without this the spring lag makes the camera chase a stale position.
      const settle = Math.max(0.25, rampIn * 0.5);
      const follow = smoothstep((t - (start + rampIn)) / settle);
      cx = lerp(anchorX, cursor.x, follow);
      cy = lerp(anchorY, cursor.y, follow);
      velocity = Math.hypot(cursor.vx, cursor.vy) * follow;
    }
  }

  const half = Math.min(0.5, 0.5 / Math.max(1, scale));
  state.scale = scale;
  state.cx = clamp(cx, half, 1 - half);
  state.cy = clamp(cy, half, 1 - half);
  state.velocity = velocity;

  const spotlight = segment.spotlight;
  if (spotlight?.enabled) {
    state.spotlight.intensity = clamp01(spotlight.dim ?? 0) * weight;
    state.spotlight.radius = clamp(spotlight.radius ?? 0, 0, 1);
    state.spotlight.feather = clamp01(spotlight.feather ?? 0);
  }
  return state;
}

/**
 * Sample `cameraAt` into keyframes for a renderer that prefers precomputed tracks. The result
 * starts shortly before the first zoom and ends shortly after the last one.
 */
export function buildCameraKeyframes(
  track: TelemetryTrack,
  segments: readonly ZoomSegment[],
  options: AutoZoomOptions = {},
): CameraKeyframe[] {
  if (segments.length === 0) return [];
  let firstStart = Number.POSITIVE_INFINITY;
  let lastEnd = Number.NEGATIVE_INFINITY;
  for (const segment of segments) {
    if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) continue;
    firstStart = Math.min(firstStart, segment.start);
    lastEnd = Math.max(lastEnd, segment.end);
  }
  if (!Number.isFinite(firstStart) || !Number.isFinite(lastEnd)) return [];

  const rate = clamp(options.sampleRate ?? 120, 24, 480);
  const preRoll = Math.max(0, options.preRoll ?? 1);
  const postRoll = Math.max(0, options.postRoll ?? 0.5);
  const duration = Math.max(trackDuration(track, options.endTime), lastEnd + postRoll);
  const from = Math.max(0, firstStart - preRoll);
  const to = Math.min(duration, Math.max(lastEnd + postRoll, from + 1 / rate));
  const count = Math.max(2, Math.floor((to - from) * rate) + 1);
  const dt = 1 / rate;

  const cursorPath = buildCursorPath(track, { sampleRate: Math.max(120, rate) });
  const cursor: CursorSample = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    visible: false,
    shape: 'arrow',
  };
  const camera: CameraState = {
    scale: 1,
    cx: 0.5,
    cy: 0.5,
    velocity: 0,
    spotlight: { intensity: 0, radius: 0, feather: 0 },
  };
  const frames: CameraKeyframe[] = new Array(count);

  for (let frame = 0; frame < count; frame += 1) {
    const t = from + frame * dt;
    cameraAt(segments, track, t, { cursorPath, cursor, out: camera });
    frames[frame] = { t, scale: camera.scale, cx: camera.cx, cy: camera.cy };
  }

  return frames;
}

/** Identity pose used when a plan has no keyframes. */
export function identityCamera(out?: CameraPose): CameraPose {
  const pose = out ?? { scale: 1, cx: 0.5, cy: 0.5 };
  pose.scale = 1;
  pose.cx = 0.5;
  pose.cy = 0.5;
  return pose;
}

/**
 * Sample a camera track at any time. Scale is interpolated in log space and the focus linearly,
 * matching the authored motion. Pass `out` to stay allocation-free.
 */
export function sampleCameraAt(
  keyframes: readonly CameraKeyframe[],
  t: number,
  out?: CameraPose,
): CameraPose {
  const pose = out ?? { scale: 1, cx: 0.5, cy: 0.5 };
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (!first || !last) return identityCamera(pose);
  if (t <= first.t) {
    pose.scale = first.scale;
    pose.cx = first.cx;
    pose.cy = first.cy;
    return pose;
  }
  if (t >= last.t) {
    pose.scale = last.scale;
    pose.cx = last.cx;
    pose.cy = last.cy;
    return pose;
  }
  const index = lastIndexAtOrBefore(keyframes, t, (frame) => frame.t);
  const before = keyframes[Math.max(0, index)];
  const after = keyframes[Math.min(keyframes.length - 1, Math.max(0, index) + 1)];
  if (!before || !after) {
    pose.scale = first.scale;
    pose.cx = first.cx;
    pose.cy = first.cy;
    return pose;
  }
  const span = after.t - before.t;
  const alpha = span > 0 ? clamp01((t - before.t) / span) : 0;
  pose.scale = logLerp(before.scale, after.scale, alpha);
  pose.cx = lerp(before.cx, after.cx, alpha);
  pose.cy = lerp(before.cy, after.cy, alpha);
  return pose;
}

/** Full plan: editable regions plus camera keyframes. */
export function planAutoZoom(track: TelemetryTrack, options: AutoZoomOptions = {}): ZoomPlan {
  const segments = buildZoomSegments(track, options);
  const keyframes = buildCameraKeyframes(track, segments, options);
  return { segments, keyframes, duration: trackDuration(track, options.endTime) };
}

export type { CameraKeyframe, CameraPose, ZoomPlan, ZoomSegment };
