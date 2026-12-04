/**
 * Reframing: derive a smooth crop path for vertical (9:16) or square (1:1) exports.
 *
 * The crop follows the cursor, and while a zoom is active it follows the zoom camera instead so
 * the subject stays put. Safe margins keep the pointer away from the crop edge; a dead-zone plus
 * a spring makes the motion calm rather than twitchy.
 */

import type { TelemetryTrack } from '../telemetry/types';
import { sampleCameraAt, trackDuration } from './autoZoom';
import { buildCursorPath, sampleCursor } from './cursor';
import type { SpringConfig } from './motion';
import {
  clamp,
  clamp01,
  lastIndexAtOrBefore,
  lerp,
  REFRAME_SPRING,
  springState,
  springStep,
} from './motion';
import type { Bounds, CameraKeyframe, CameraPose, CursorSample, ReframeKeyframe } from './types';

export interface ReframeOptions {
  /** Target aspect ratio, width / height. Default 9/16. */
  targetAspect?: number;
  /** Keyframes per second. */
  sampleRate?: number;
  /** Fraction of the crop kept clear around the subject. */
  safe?: number;
  /** Fraction of the crop the subject may roam before the crop pans. */
  deadZone?: number;
  spring?: Partial<SpringConfig>;
  /** Optional zoom camera; used as the focus while zoomed. */
  camera?: readonly CameraKeyframe[];
  endTime?: number;
}

/** Crop size for a target aspect, in normalized source coordinates. */
export function reframeSize(
  sourceWidth: number,
  sourceHeight: number,
  targetAspect: number,
): { w: number; h: number } {
  const width = sourceWidth > 0 ? sourceWidth : 1920;
  const height = sourceHeight > 0 ? sourceHeight : 1080;
  const sourceAspect = width / height;
  const target = Math.max(0.01, Number.isFinite(targetAspect) ? targetAspect : 9 / 16);
  if (sourceAspect >= target) {
    return { w: target / sourceAspect, h: 1 };
  }
  return { w: 1, h: sourceAspect / target };
}

function safeRange(size: number, safe: number): { min: number; max: number } {
  const hardMin = size / 2;
  const hardMax = 1 - size / 2;
  const inset = safe * size;
  const min = hardMin + inset;
  const max = hardMax - inset;
  return min <= max ? { min, max } : { min: hardMin, max: hardMax };
}

function mergeSpring(overrides?: Partial<SpringConfig>): SpringConfig {
  return {
    stiffness: Math.max(1, overrides?.stiffness ?? REFRAME_SPRING.stiffness),
    damping: Math.max(0, overrides?.damping ?? REFRAME_SPRING.damping),
    mass: Math.max(1e-4, overrides?.mass ?? REFRAME_SPRING.mass),
  };
}

/**
 * Build the crop path. Returns one keyframe per sample from 0 to the recording duration.
 */
export function planReframe(
  track: TelemetryTrack,
  options: ReframeOptions = {},
): ReframeKeyframe[] {
  const duration = trackDuration(track, options.endTime);
  if (duration <= 0) return [];
  const rate = clamp(options.sampleRate ?? 60, 10, 240);
  const count = Math.max(2, Math.floor(duration * rate) + 1);
  const dt = 1 / rate;
  const size = reframeSize(track.width, track.height, options.targetAspect ?? 9 / 16);
  const safeX = safeRange(size.w, clamp01(options.safe ?? 0.06));
  const safeY = safeRange(size.h, clamp01(options.safe ?? 0.06));
  const deadX = Math.max(0, options.deadZone ?? 0.6) * size.w * 0.5;
  const deadY = Math.max(0, options.deadZone ?? 0.6) * size.h * 0.5;
  const config = mergeSpring(options.spring);
  const cursorPath = buildCursorPath(track);
  const camera = options.camera;

  const centreX = springState(0.5);
  const centreY = springState(0.5);
  let targetX = 0.5;
  let targetY = 0.5;
  const cursor: CursorSample = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    visible: false,
    shape: 'arrow',
  };
  const zoom: CameraPose = { scale: 1, cx: 0.5, cy: 0.5 };
  const frames: ReframeKeyframe[] = new Array(count);

  for (let frame = 0; frame < count; frame += 1) {
    const t = frame * dt;
    let focusX = targetX;
    let focusY = targetY;
    sampleCursor(cursorPath, t, cursor);
    if (cursor.visible) {
      focusX = cursor.x;
      focusY = cursor.y;
    }
    if (camera) {
      sampleCameraAt(camera, t, zoom);
      if (zoom.scale > 1.02) {
        focusX = zoom.cx;
        focusY = zoom.cy;
      }
    }

    if (focusX > targetX + deadX) targetX = focusX - deadX;
    else if (focusX < targetX - deadX) targetX = focusX + deadX;
    if (focusY > targetY + deadY) targetY = focusY - deadY;
    else if (focusY < targetY - deadY) targetY = focusY + deadY;
    targetX = clamp(targetX, safeX.min, safeX.max);
    targetY = clamp(targetY, safeY.min, safeY.max);

    springStep(centreX, targetX, dt, config);
    springStep(centreY, targetY, dt, config);
    frames[frame] = {
      t,
      cx: clamp(centreX.value, size.w / 2, 1 - size.w / 2),
      cy: clamp(centreY.value, size.h / 2, 1 - size.h / 2),
      w: size.w,
      h: size.h,
    };
  }

  return frames;
}

/** Sample a crop path at any time. Pass `out` for a zero-allocation read. */
export function sampleReframe(
  keyframes: readonly ReframeKeyframe[],
  t: number,
  out?: ReframeKeyframe,
): ReframeKeyframe {
  const target = out ?? { t: 0, cx: 0.5, cy: 0.5, w: 1, h: 1 };
  const first = keyframes[0];
  const last = keyframes[keyframes.length - 1];
  if (!first || !last) {
    target.t = t;
    target.cx = 0.5;
    target.cy = 0.5;
    target.w = 1;
    target.h = 1;
    return target;
  }
  target.t = t;
  if (t <= first.t) {
    target.cx = first.cx;
    target.cy = first.cy;
    target.w = first.w;
    target.h = first.h;
    return target;
  }
  if (t >= last.t) {
    target.cx = last.cx;
    target.cy = last.cy;
    target.w = last.w;
    target.h = last.h;
    return target;
  }
  const index = Math.max(
    0,
    lastIndexAtOrBefore(keyframes, t, (frame) => frame.t),
  );
  const before = keyframes[index] ?? first;
  const after = keyframes[index + 1] ?? last;
  const span = after.t - before.t;
  const alpha = span > 0 ? clamp01((t - before.t) / span) : 0;
  target.cx = lerp(before.cx, after.cx, alpha);
  target.cy = lerp(before.cy, after.cy, alpha);
  target.w = lerp(before.w, after.w, alpha);
  target.h = lerp(before.h, after.h, alpha);
  return target;
}

/** Crop rectangle in normalized source coordinates, ready for the compositor. */
export function reframeRect(keyframe: ReframeKeyframe): Bounds {
  return {
    x: keyframe.cx - keyframe.w / 2,
    y: keyframe.cy - keyframe.h / 2,
    w: keyframe.w,
    h: keyframe.h,
  };
}
