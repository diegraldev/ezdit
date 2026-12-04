/**
 * Pure geometry for direct manipulation in the preview.
 *
 * Every function here is framework-free and unit-tested. Coordinates are project pixels
 * (1920x1080 by default) unless a `Viewport` conversion is done by the caller.
 */
import type { CameraState, ZoomFocus, ZoomSegment } from '@/engine/autoedit/types';
import { selectCameraClip } from '@/engine/render/layout';
import { type CameraKeyframes, cameraFromKeyframes, writeZoomCamera } from '@/engine/render/math';
import { type Camera, identityCamera } from '@/engine/render/types';
import type { Clip, Project, Transform } from '@/state/schema';

export type { ZoomSegment } from '@/engine/autoedit/types';

const DEG = Math.PI / 180;
/** Values below this are treated as floating-point noise when comparing transforms. */
const EPSILON = 1e-4;

/** Smallest effective (rendered) edge length during a free resize, in project pixels. */
export const MIN_SIZE = 32;

export type ResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

export const RESIZE_HANDLES: readonly ResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The subset of a clip the overlay needs to hit-test and draw. */
export interface SelectableClip {
  id: string;
  transform: Transform;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function safeScale(transform: Transform): number {
  return Number.isFinite(transform.scale) && transform.scale > 0 ? transform.scale : 1;
}

export function clipCenter(transform: Transform): Point {
  return { x: transform.x + transform.width / 2, y: transform.y + transform.height / 2 };
}

/** Rendered rectangle before rotation. `scale` grows the box around its centre. */
export function effectiveRect(transform: Transform): Rect {
  const center = clipCenter(transform);
  const scale = safeScale(transform);
  const width = transform.width * scale;
  const height = transform.height * scale;
  return { x: center.x - width / 2, y: center.y - height / 2, width, height };
}

/** Axis-aligned bounding box of a rotated, scaled clip. */
export function boundsOf(transform: Transform): Rect {
  if (!transform.rotation) return effectiveRect(transform);
  const corners = clipCorners(transform);
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const corner of corners) {
    minX = Math.min(minX, corner.x);
    minY = Math.min(minY, corner.y);
    maxX = Math.max(maxX, corner.x);
    maxY = Math.max(maxY, corner.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function unionBounds(transforms: readonly Transform[]): Rect | null {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const transform of transforms) {
    const bounds = boundsOf(transform);
    minX = Math.min(minX, bounds.x);
    minY = Math.min(minY, bounds.y);
    maxX = Math.max(maxX, bounds.x + bounds.width);
    maxY = Math.max(maxY, bounds.y + bounds.height);
  }
  if (!Number.isFinite(minX)) return null;
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** Corners in world space: top-left, top-right, bottom-right, bottom-left. */
export function clipCorners(transform: Transform): [Point, Point, Point, Point] {
  const center = clipCenter(transform);
  const rect = effectiveRect(transform);
  const halfWidth = rect.width / 2;
  const halfHeight = rect.height / 2;
  const rad = transform.rotation * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const corner = (x: number, y: number): Point => ({
    x: center.x + x * cos - y * sin,
    y: center.y + x * sin + y * cos,
  });
  return [
    corner(-halfWidth, -halfHeight),
    corner(halfWidth, -halfHeight),
    corner(halfWidth, halfHeight),
    corner(-halfWidth, halfHeight),
  ];
}

export function pointInClip(transform: Transform, point: Point): boolean {
  const center = clipCenter(transform);
  const rad = -transform.rotation * DEG;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  const localX = dx * cos - dy * sin;
  const localY = dx * sin + dy * cos;
  const rect = effectiveRect(transform);
  return Math.abs(localX) <= rect.width / 2 && Math.abs(localY) <= rect.height / 2;
}

/** First clip under the point. Callers pass clips in top-most-first order. */
export function hitTestClips(
  clips: readonly SelectableClip[],
  point: Point,
): SelectableClip | undefined {
  for (const clip of clips) {
    if (pointInClip(clip.transform, point)) return clip;
  }
  return undefined;
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

/**
 * Drop NaN/Infinity and clamp a transform into the range the renderer and hit-tester assume.
 * A corrupt gesture sample must never poison the document or produce a zero-size box.
 */
export function sanitizeTransform(transform: Transform): Transform {
  const width = Math.max(1, finite(transform.width, 1));
  const height = Math.max(1, finite(transform.height, 1));
  return {
    ...transform,
    x: finite(transform.x, 0),
    y: finite(transform.y, 0),
    width,
    height,
    scale: Math.max(0.01, finite(transform.scale, 1)),
    rotation: normalizeRotation(finite(transform.rotation, 0)),
    opacity: clamp(finite(transform.opacity, 1), 0, 1),
    radius: Math.max(0, finite(transform.radius, 0)),
  };
}

/** Translate while ignoring non-finite deltas (defensive for synthetic/touch samples). */
export function translateTransform(transform: Transform, dx: number, dy: number): Transform {
  const safeDx = finite(dx, 0);
  const safeDy = finite(dy, 0);
  return { ...transform, x: finite(transform.x, 0) + safeDx, y: finite(transform.y, 0) + safeDy };
}

/**
 * Keep a moved clip reachable: its centre may not leave the canvas by more than `overshoot`
 * (a fraction of the canvas). Rotation and scale never change here.
 */
export function clampTransformToCanvas(
  transform: Transform,
  canvas: Size,
  overshoot = 0.2,
): Transform {
  const safe = sanitizeTransform(transform);
  const limitX = Math.max(0, finite(overshoot, 0.2)) * safe.width * safe.scale;
  const limitY = Math.max(0, finite(overshoot, 0.2)) * safe.height * safe.scale;
  const center = clipCenter(safe);
  return {
    ...safe,
    x: safe.x + clamp(center.x, -limitX, canvas.width + limitX) - center.x,
    y: safe.y + clamp(center.y, -limitY, canvas.height + limitY) - center.y,
  };
}

/**
 * Correction that keeps a group's bounding box reachable. The box centre may leave the canvas
 * by `overshoot` × its own size, so clips can still hang off the edge like a real design tool
 * without becoming impossible to grab again.
 */
export function clampBoundsToCanvas(bounds: Rect, canvas: Size, overshoot = 0.2): Point {
  if (!isFiniteRect(bounds)) return { x: 0, y: 0 };
  const limitX = Math.max(0, finite(overshoot, 0.2)) * bounds.width;
  const limitY = Math.max(0, finite(overshoot, 0.2)) * bounds.height;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return {
    x: clamp(centerX, -limitX, canvas.width + limitX) - centerX,
    y: clamp(centerY, -limitY, canvas.height + limitY) - centerY,
  };
}

export interface ResizeOptions {
  /** Shift: keep the original width/height ratio. */
  keepAspect?: boolean;
  /** Alt: resize around the centre instead of anchoring the opposite edge. */
  fromCenter?: boolean;
  minSize?: number;
}

function normalizeRotation(rotation: number): number {
  const wrapped = (((rotation + 180) % 360) + 360) % 360;
  return wrapped - 180;
}

/**
 * Resize from one of eight handles. `delta` is the pointer movement in world pixels since the
 * gesture started. Widths and heights stay unscaled; `scale` is untouched.
 */
export function resizeTransform(
  original: Transform,
  handle: ResizeHandle,
  delta: Point,
  options: ResizeOptions = {},
): Transform {
  const scale = safeScale(original);
  const rad = original.rotation * DEG;
  const ux = Math.cos(rad);
  const uy = Math.sin(rad);
  const vx = -Math.sin(rad);
  const vy = Math.cos(rad);
  const du = delta.x * ux + delta.y * uy;
  const dv = delta.x * vx + delta.y * vy;

  const sx =
    handle === 'e' || handle === 'ne' || handle === 'se'
      ? 1
      : handle === 'w' || handle === 'nw' || handle === 'sw'
        ? -1
        : 0;
  const sy =
    handle === 's' || handle === 'se' || handle === 'sw'
      ? 1
      : handle === 'n' || handle === 'ne' || handle === 'nw'
        ? -1
        : 0;

  const min = options.minSize ?? MIN_SIZE;
  const factor = options.fromCenter ? 2 : 1;
  const baseWidth = Math.max(original.width * scale, 1);
  const baseHeight = Math.max(original.height * scale, 1);
  let width = baseWidth + sx * du * factor;
  let height = baseHeight + sy * dv * factor;
  if (sx === 0) width = baseWidth;
  if (sy === 0) height = baseHeight;

  const ratio = baseHeight / baseWidth;
  if (options.keepAspect) {
    if (sx !== 0 && sy !== 0) {
      const kx = width / baseWidth;
      const ky = height / baseHeight;
      const k = Math.abs(kx - 1) >= Math.abs(ky - 1) ? kx : ky;
      width = baseWidth * k;
      height = baseHeight * k;
    } else if (sx !== 0) {
      height = width * ratio;
    } else if (sy !== 0) {
      width = height / ratio;
    }
    const k = Math.max(
      width / baseWidth,
      height / baseHeight,
      min / baseWidth,
      min / baseHeight,
      0.01,
    );
    width = baseWidth * k;
    height = baseHeight * k;
  } else {
    width = Math.max(min, width);
    height = Math.max(min, height);
  }

  const shiftU = options.fromCenter ? 0 : (sx * (width - baseWidth)) / 2;
  const shiftV = options.fromCenter ? 0 : (sy * (height - baseHeight)) / 2;
  const center = clipCenter(original);
  const centerX = center.x + shiftU * ux + shiftV * vx;
  const centerY = center.y + shiftU * uy + shiftV * vy;

  return sanitizeTransform({
    ...original,
    x: centerX - width / 2 / scale,
    y: centerY - height / 2 / scale,
    width: width / scale,
    height: height / scale,
  });
}

function handleAxes(handle: ResizeHandle): { sx: number; sy: number } {
  const sx =
    handle === 'e' || handle === 'ne' || handle === 'se' ? 1 : handle.includes('w') ? -1 : 0;
  const sy =
    handle === 's' || handle === 'se' || handle === 'sw' ? 1 : handle.includes('n') ? -1 : 0;
  return { sx, sy };
}

/** A zero-size probe at the edge/corner the handle moves, used for edge snapping. */
function movingProbe(bounds: Rect, handle: ResizeHandle): Rect {
  const { sx, sy } = handleAxes(handle);
  const x = sx > 0 ? bounds.x + bounds.width : sx < 0 ? bounds.x : bounds.x + bounds.width / 2;
  const y = sy > 0 ? bounds.y + bounds.height : sy < 0 ? bounds.y : bounds.y + bounds.height / 2;
  return { x, y, width: 0, height: 0 };
}

export interface SnappedResize {
  transform: Transform;
  guides: SnapGuide[];
}

/**
 * Resize and snap the moving edge/corner to canvas or neighbour guides. Only axes that the
 * handle actually moves are corrected, so the anchored edge never drifts.
 */
export function resizeTransformSnapped(
  original: Transform,
  handle: ResizeHandle,
  delta: Point,
  options: ResizeOptions & { snap?: SnapOptions } = {},
): SnappedResize {
  const resizeOptions: ResizeOptions = {
    keepAspect: options.keepAspect,
    fromCenter: options.fromCenter,
    minSize: options.minSize,
  };
  const draft = resizeTransform(original, handle, delta, resizeOptions);
  const snap = options.snap;
  if (!snap || options.fromCenter) return { transform: draft, guides: [] };

  const { sx, sy } = handleAxes(handle);
  const result = snapBounds(movingProbe(boundsOf(draft), handle), snap);
  const dx = sx === 0 ? 0 : result.dx;
  const dy = sy === 0 ? 0 : result.dy;
  if (dx === 0 && dy === 0) return { transform: draft, guides: [] };

  return {
    transform: resizeTransform(
      original,
      handle,
      { x: delta.x + dx, y: delta.y + dy },
      resizeOptions,
    ),
    guides: result.guides.filter((guide) =>
      guide.axis === 'x' ? sx !== 0 && dx !== 0 : sy !== 0 && dy !== 0,
    ),
  };
}

export interface RotateOptions {
  /** Shift: snap to `snapStep` degrees. */
  snap?: boolean;
  snapStep?: number;
}

export function pointerAngle(center: Point, point: Point): number {
  return Math.atan2(point.y - center.y, point.x - center.x) / DEG;
}

/** Rotation follows the pointer around the clip centre; Shift snaps to 15° by default. */
export function rotateTransform(
  original: Transform,
  start: Point,
  current: Point,
  options: RotateOptions = {},
): Transform {
  const center = clipCenter(original);
  const delta = pointerAngle(center, current) - pointerAngle(center, start);
  let rotation = original.rotation + delta;
  if (options.snap) {
    const step = options.snapStep ?? 15;
    rotation = Math.round(rotation / step) * step;
  }
  return sanitizeTransform({ ...original, rotation: normalizeRotation(rotation) });
}

export interface SnapGuide {
  axis: 'x' | 'y';
  /** World position of the guide line. */
  position: number;
}

export interface SnapOptions {
  canvas: Size;
  /** Other clips, as axis-aligned boxes. */
  targets?: readonly Rect[];
  /** Composition safe area (the padded content inset), snapped like canvas edges. */
  safeArea?: Rect | null;
  /** Snap distance in world pixels (callers divide a screen threshold by viewport scale). */
  threshold: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: SnapGuide[];
}

/**
 * Background padding insets the content by `1 − padding/100 × 0.4`, the same
 * convention the compositor uses. The result is centred on the canvas.
 */
export function contentRect(canvas: Size, padding = 0): Rect {
  const width = Math.max(1, finite(canvas.width, 1));
  const height = Math.max(1, finite(canvas.height, 1));
  const factor = 1 - (clamp(finite(padding, 0), 0, 100) / 100) * 0.4;
  const innerWidth = Math.max(1, width * factor);
  const innerHeight = Math.max(1, height * factor);
  return {
    x: (width - innerWidth) / 2,
    y: (height - innerHeight) / 2,
    width: innerWidth,
    height: innerHeight,
  };
}

function isFiniteRect(rect: Rect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.width) &&
    Number.isFinite(rect.height)
  );
}

function nearestDelta(
  values: readonly number[],
  targets: readonly number[],
  threshold: number,
): { delta: number; line: number } | null {
  let best: { delta: number; line: number } | null = null;
  for (const value of values) {
    for (const target of targets) {
      const delta = target - value;
      if (Math.abs(delta) > threshold) continue;
      if (!best || Math.abs(delta) < Math.abs(best.delta)) best = { delta, line: target };
    }
  }
  return best;
}

/**
 * Snap a moving box to canvas edges/centre and to other clips' edges/centres.
 * Returns the correction to apply plus the lines to draw.
 */
export function snapBounds(bounds: Rect, options: SnapOptions): SnapResult {
  if (!isFiniteRect(bounds)) return { dx: 0, dy: 0, guides: [] };
  const xs = [bounds.x, bounds.x + bounds.width / 2, bounds.x + bounds.width];
  const ys = [bounds.y, bounds.y + bounds.height / 2, bounds.y + bounds.height];
  const targetXs = [0, options.canvas.width / 2, options.canvas.width];
  const targetYs = [0, options.canvas.height / 2, options.canvas.height];
  const safeArea = options.safeArea;
  if (safeArea && isFiniteRect(safeArea)) {
    targetXs.push(safeArea.x, safeArea.x + safeArea.width / 2, safeArea.x + safeArea.width);
    targetYs.push(safeArea.y, safeArea.y + safeArea.height / 2, safeArea.y + safeArea.height);
  }
  for (const target of options.targets ?? []) {
    targetXs.push(target.x, target.x + target.width / 2, target.x + target.width);
    targetYs.push(target.y, target.y + target.height / 2, target.y + target.height);
  }

  const x = nearestDelta(xs, targetXs, options.threshold);
  const y = nearestDelta(ys, targetYs, options.threshold);
  const guides: SnapGuide[] = [];
  if (x) guides.push({ axis: 'x', position: x.line });
  if (y) guides.push({ axis: 'y', position: y.line });
  return { dx: x?.delta ?? 0, dy: y?.delta ?? 0, guides };
}

export function rectFromPoints(a: Point, b: Point): Rect {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  };
}

export function rectCorners(rect: Rect): Point[] {
  return [
    { x: rect.x, y: rect.y },
    { x: rect.x + rect.width, y: rect.y },
    { x: rect.x + rect.width, y: rect.y + rect.height },
    { x: rect.x, y: rect.y + rect.height },
  ];
}

function polygonAxes(polygon: readonly Point[]): Point[] {
  const axes: Point[] = [];
  for (let index = 0; index < polygon.length; index += 1) {
    const current = polygon[index];
    const next = polygon[(index + 1) % polygon.length];
    if (!current || !next) continue;
    const edgeX = next.x - current.x;
    const edgeY = next.y - current.y;
    const length = Math.hypot(edgeX, edgeY);
    if (length < 1e-6) continue;
    axes.push({ x: -edgeY / length, y: edgeX / length });
  }
  return axes;
}

function projectPolygon(polygon: readonly Point[], axis: Point): { min: number; max: number } {
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const point of polygon) {
    const value = point.x * axis.x + point.y * axis.y;
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return { min, max };
}

/** Separating-axis test for two convex polygons (rotated clips vs. the marquee). */
export function polygonsIntersect(a: readonly Point[], b: readonly Point[]): boolean {
  for (const axis of [...polygonAxes(a), ...polygonAxes(b)]) {
    const projectedA = projectPolygon(a, axis);
    const projectedB = projectPolygon(b, axis);
    if (projectedA.max < projectedB.min || projectedB.max < projectedA.min) return false;
  }
  return true;
}

/** Clip ids whose rotated footprint overlaps the marquee. */
export function marqueeSelection(clips: readonly SelectableClip[], marquee: Rect): string[] {
  if (marquee.width < 0.5 && marquee.height < 0.5) return [];
  const frame = rectCorners(marquee);
  return clips
    .filter((clip) => polygonsIntersect(clipCorners(clip.transform), frame))
    .map((clip) => clip.id);
}

/** Visible, editable video clips at `time`, top-most first (project track order). */
export function visibleClips(project: Project, time: number): Clip[] {
  const clips: Clip[] = [];
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.locked || track.muted) continue;
    for (const clip of track.clips) {
      if (time >= clip.start && time < clip.start + clip.duration) clips.push(clip);
    }
  }
  return clips;
}

// ---------------------------------------------------------------------------------------------
// Preview camera

/**
 * The camera the WS-3 compositor renders with at `time`: zoom segments win, otherwise the
 * top-most active clip with transform keyframes. Sharing this mapping keeps selection geometry
 * aligned with the rendered frame at any zoom level.
 */
export function previewCamera(project: Project, time: number): Camera {
  const width = Math.max(1, project.canvas.width);
  const height = Math.max(1, project.canvas.height);
  const zooms = readZooms(project);
  if (zooms.length > 0) {
    const current: CameraState = {
      scale: 1,
      cx: 0.5,
      cy: 0.5,
      velocity: 0,
      spotlight: { intensity: 0, radius: 0, feather: 0 },
    };
    const previous: CameraState = { ...current, spotlight: { ...current.spotlight } };
    const camera = identityCamera(width / 2, height / 2);
    writeZoomCamera(camera, current, previous, zooms, time, width, height);
    return camera;
  }
  const keyframes: CameraKeyframes | undefined = selectCameraClip(project, time)?.keyframes;
  return cameraFromKeyframes(keyframes, time, width, height);
}

function cameraScale(camera: Camera): number {
  return Math.max(finite(camera.scale, 1), 1e-4);
}

/** Project pixels → camera-space pixels (what the compositor draws). */
export function projectPointToCamera(point: Point, camera: Camera, canvas: Size): Point {
  const scale = cameraScale(camera);
  return {
    x: Math.max(1, canvas.width) / 2 + (point.x - camera.centerX) * scale,
    y: Math.max(1, canvas.height) / 2 + (point.y - camera.centerY) * scale,
  };
}

/** Camera-space pixels → project pixels (inverse of `projectPointToCamera`). */
export function cameraPointToProject(point: Point, camera: Camera, canvas: Size): Point {
  const scale = cameraScale(camera);
  return {
    x: finite(camera.centerX, 0) + (point.x - Math.max(1, canvas.width) / 2) / scale,
    y: finite(camera.centerY, 0) + (point.y - Math.max(1, canvas.height) / 2) / scale,
  };
}

export function cameraRect(rect: Rect, camera: Camera, canvas: Size): Rect {
  const scale = cameraScale(camera);
  const center = projectPointToCamera(
    { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 },
    camera,
    canvas,
  );
  return {
    x: center.x - (rect.width * scale) / 2,
    y: center.y - (rect.height * scale) / 2,
    width: rect.width * scale,
    height: rect.height * scale,
  };
}

// ---------------------------------------------------------------------------------------------
// Zoom focus

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;

function readFocus(value: unknown): ZoomFocus | null {
  if (!value || typeof value !== 'object') return null;
  const focus = value as Record<string, unknown>;
  const x = typeof focus.x === 'number' ? clamp(focus.x, 0, 1) : 0.5;
  const y = typeof focus.y === 'number' ? clamp(focus.y, 0, 1) : 0.5;
  return {
    mode: focus.mode === 'auto' ? 'auto' : 'fixed',
    x: Number.isFinite(x) ? x : 0.5,
    y: Number.isFinite(y) ? y : 0.5,
  };
}

function isZoomSegment(value: unknown): value is ZoomSegment {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    Number.isFinite(candidate.start) &&
    Number.isFinite(candidate.end) &&
    Number.isFinite(candidate.scale) &&
    readFocus(candidate.focus) !== null
  );
}

/**
 * Read `project.zooms` defensively and normalise only what the overlay edits. Optional fields
 * (spotlight, ease, click hints) survive untouched so the auto-edit planner keeps its data.
 */
export function readZooms(project: unknown): ZoomSegment[] {
  if (!project || typeof project !== 'object') return [];
  const zooms = (project as { zooms?: unknown }).zooms;
  if (!Array.isArray(zooms)) return [];
  return zooms.filter(isZoomSegment).map((zoom) => ({
    ...zoom,
    scale: clamp(zoom.scale, MIN_ZOOM, MAX_ZOOM),
    focus: readFocus(zoom.focus) ?? { mode: 'fixed', x: 0.5, y: 0.5 },
  }));
}

export function activeZoom(zooms: readonly ZoomSegment[], time: number): ZoomSegment | undefined {
  return zooms.find((zoom) => time >= zoom.start && time < zoom.end);
}

/** World rectangle that the zoomed camera shows. */
export function zoomedArea(zoom: ZoomSegment, canvas: Size): Rect {
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);
  const scale = Math.max(finite(zoom.scale, 1), MIN_ZOOM);
  const areaWidth = width / scale;
  const areaHeight = height / scale;
  return {
    x: zoom.focus.x * width - areaWidth / 2,
    y: zoom.focus.y * height - areaHeight / 2,
    width: areaWidth,
    height: areaHeight,
  };
}

/** Keep the framed area inside the canvas, so the preview never shows empty space. */
export function clampZoomFocus(focus: Point, scale: number, canvas: Size): Point {
  const width = Math.max(1, canvas.width);
  const height = Math.max(1, canvas.height);
  const factor = Math.max(finite(scale, 1), MIN_ZOOM);
  const halfWidth = width / factor / 2;
  const halfHeight = height / factor / 2;
  const minX = halfWidth / width;
  const minY = halfHeight / height;
  return {
    x: clamp(finite(focus.x, 0.5), minX, 1 - minX),
    y: clamp(finite(focus.y, 0.5), minY, 1 - minY),
  };
}

/**
 * Point the camera at a world position. Interacting with the reticle is an explicit choice,
 * so the segment switches from `auto` to `fixed` focus.
 */
export function setZoomFocus(zoom: ZoomSegment, focus: Point, canvas: Size): ZoomSegment {
  const point = clampZoomFocus({ x: focus.x, y: focus.y }, zoom.scale, canvas);
  if (
    zoom.focus.mode === 'fixed' &&
    Math.abs(zoom.focus.x - point.x) < EPSILON &&
    Math.abs(zoom.focus.y - point.y) < EPSILON
  ) {
    return zoom;
  }
  return { ...zoom, focus: { mode: 'fixed', x: point.x, y: point.y } };
}

/** Set the zoom factor, keeping the framed area inside the canvas. */
export function setZoomScale(zoom: ZoomSegment, scale: number, canvas: Size): ZoomSegment {
  const next = clamp(finite(scale, zoom.scale), MIN_ZOOM, MAX_ZOOM);
  const point = clampZoomFocus({ x: zoom.focus.x, y: zoom.focus.y }, next, canvas);
  if (
    Math.abs(zoom.scale - next) < EPSILON &&
    point.x === zoom.focus.x &&
    point.y === zoom.focus.y
  ) {
    return zoom;
  }
  return { ...zoom, scale: next, focus: { ...zoom.focus, x: point.x, y: point.y } };
}

/** Wheel over the zoom rectangle: up (negative delta) zooms in, clamped to 1x–4x. */
export function zoomScaleFromWheel(scale: number, deltaY: number): number {
  const next = finite(scale, 1) * Math.exp(-finite(deltaY, 0) * 0.0015);
  return clamp(Number(next.toFixed(2)), MIN_ZOOM, MAX_ZOOM);
}

function sameZoomSegment(a: ZoomSegment, b: ZoomSegment): boolean {
  return (
    Math.abs(a.start - b.start) < EPSILON &&
    Math.abs(a.end - b.end) < EPSILON &&
    Math.abs(a.scale - b.scale) < EPSILON &&
    a.focus.mode === b.focus.mode &&
    Math.abs(a.focus.x - b.focus.x) < EPSILON &&
    Math.abs(a.focus.y - b.focus.y) < EPSILON
  );
}

/**
 * Pure document op for one zoom block: replace its editable fields, keep every optional
 * auto-edit field, and return the original project when nothing changed. The store wraps this
 * in a transaction so one reticle gesture is one undo entry.
 */
export function replaceZoom(project: Project, next: ZoomSegment): Project {
  if (!next || typeof next.id !== 'string') return project;
  const zooms = readZooms(project);
  const index = zooms.findIndex((zoom) => zoom.id === next.id);
  const current = zooms[index];
  if (!current) return project;

  const normalized: ZoomSegment = {
    ...next,
    scale: clamp(finite(next.scale, current.scale), MIN_ZOOM, MAX_ZOOM),
    focus: {
      mode: next.focus?.mode === 'auto' ? 'auto' : 'fixed',
      x: clamp(finite(next.focus?.x, current.focus.x), 0, 1),
      y: clamp(finite(next.focus?.y, current.focus.y), 0, 1),
    },
  };
  if (sameZoomSegment(current, normalized)) return project;
  return {
    ...project,
    zooms: zooms.map((zoom, position) => (position === index ? normalized : zoom)),
    updatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------
// Webcam bubble presets

export type BubbleCorner = 'nw' | 'ne' | 'sw' | 'se';

export const BUBBLE_CORNERS: readonly BubbleCorner[] = ['nw', 'ne', 'sw', 'se'];

export const BUBBLE_MARGIN = 48;

export function bubblePreset(
  canvas: Size,
  size: Size,
  corner: BubbleCorner,
  margin = BUBBLE_MARGIN,
): Rect {
  const x = corner === 'nw' || corner === 'sw' ? margin : canvas.width - size.width - margin;
  const y = corner === 'nw' || corner === 'ne' ? margin : canvas.height - size.height - margin;
  return { x, y, width: size.width, height: size.height };
}

export interface BubbleSnap {
  dx: number;
  dy: number;
  corner: BubbleCorner;
}

/** Snap a dragged bubble to the nearest inset corner when it gets close. */
export function snapBubbleCorner(
  bounds: Rect,
  canvas: Size,
  threshold: number,
  margin = BUBBLE_MARGIN,
): BubbleSnap | null {
  let best: BubbleSnap | null = null;
  for (const corner of BUBBLE_CORNERS) {
    const preset = bubblePreset(
      canvas,
      { width: bounds.width, height: bounds.height },
      corner,
      margin,
    );
    const dx = preset.x - bounds.x;
    const dy = preset.y - bounds.y;
    if (Math.abs(dx) > threshold || Math.abs(dy) > threshold) continue;
    if (!best || Math.abs(dx) + Math.abs(dy) < Math.abs(best.dx) + Math.abs(best.dy)) {
      best = { dx, dy, corner };
    }
  }
  return best;
}

/** Move a bubble to a corner preset, keeping its current size and rotation. */
export function placeBubble(
  transform: Transform,
  canvas: Size,
  corner: BubbleCorner,
  margin = BUBBLE_MARGIN,
): Transform {
  const rect = effectiveRect(transform);
  const preset = bubblePreset(canvas, { width: rect.width, height: rect.height }, corner, margin);
  return {
    ...transform,
    x: preset.x + preset.width / 2 - transform.width / 2,
    y: preset.y + preset.height / 2 - transform.height / 2,
  };
}

/** Quick-resize a bubble around its centre (webcam size presets). */
export function resizeBubble(transform: Transform, factor: number): Transform {
  const scale = safeScale(transform);
  const center = clipCenter(transform);
  const rect = effectiveRect(transform);
  const width = Math.max(MIN_SIZE, rect.width * factor);
  const height = Math.max(MIN_SIZE, rect.height * factor);
  return {
    ...transform,
    x: center.x - width / 2 / scale,
    y: center.y - height / 2 / scale,
    width: width / scale,
    height: height / scale,
  };
}
