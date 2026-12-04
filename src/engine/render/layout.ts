import type { CameraState } from '@/engine/autoedit/types';
import { timelineToSource } from '@/engine/media/time';
import type {
  Background,
  Clip,
  CropRect,
  MaskShape,
  MaskStyle,
  Project,
  Track,
} from '@/state/schema';
import {
  applyEasing,
  clamp,
  EPSILON,
  evaluateKeyframes,
  smoothstep,
  writeCamera,
  writeZoomCamera,
} from './math';
import {
  type BuildSceneOptions,
  type Camera,
  type ClipPlacement,
  identityCamera,
  type Scene,
  type SceneBackground,
  type SceneLayer,
} from './types';

const PRESET_INDEX: Record<string, number> = {
  aurora: 0,
  mesh: 1,
  waves: 2,
  plasma: 3,
  sunset: 4,
  silk: 5,
};

export interface UvRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Object-fit cover mapping for a texture inside a (possibly cropped) box. */
export function writeCoverUV(
  out: UvRect,
  textureWidth: number,
  textureHeight: number,
  boxWidth: number,
  boxHeight: number,
  crop?: CropRect,
): UvRect {
  if (
    !Number.isFinite(textureWidth) ||
    !Number.isFinite(textureHeight) ||
    textureWidth <= 0 ||
    textureHeight <= 0 ||
    boxWidth <= 0 ||
    boxHeight <= 0
  ) {
    out.x = 0;
    out.y = 0;
    out.width = 1;
    out.height = 1;
    return out;
  }

  const boxAspect = boxWidth / boxHeight;
  const textureAspect = textureWidth / textureHeight;
  let visibleWidth = 1;
  let visibleHeight = 1;
  if (boxAspect > textureAspect) {
    visibleHeight = textureAspect / boxAspect;
  } else if (boxAspect < textureAspect) {
    visibleWidth = boxAspect / textureAspect;
  }

  let x = (1 - visibleWidth) / 2;
  let y = (1 - visibleHeight) / 2;
  let width = visibleWidth;
  let height = visibleHeight;

  if (crop) {
    const cx = clamp(crop.x, 0, 1);
    const cy = clamp(crop.y, 0, 1);
    const cw = clamp(crop.width, 0, 1 - cx);
    const ch = clamp(crop.height, 0, 1 - cy);
    if (cw > EPSILON && ch > EPSILON) {
      x = cx + x * cw;
      y = cy + y * ch;
      width = width * cw;
      height = height * ch;
    }
  }

  out.x = x;
  out.y = y;
  out.width = width;
  out.height = height;
  return out;
}

/** Allocation-free callers use `writeCoverUV`; this variant is for tests. */
export function fitCoverUV(
  textureWidth: number,
  textureHeight: number,
  boxWidth: number,
  boxHeight: number,
  crop?: CropRect,
): UvRect {
  return writeCoverUV(
    { x: 0, y: 0, width: 1, height: 1 },
    textureWidth,
    textureHeight,
    boxWidth,
    boxHeight,
    crop,
  );
}

/** Composition padding: 50 leaves 80 % of each axis (Screen Studio convention). */
export function paddingScale(padding: number | undefined): number {
  if (padding === undefined || !Number.isFinite(padding)) return 1;
  return 1 - (clamp(padding, 0, 100) / 100) * 0.4;
}

export function backgroundPresetIndex(preset: Background['preset']): number {
  if (!preset) return -1;
  const index = PRESET_INDEX[preset];
  return index === undefined ? -1 : index;
}

const MASK_KIND: Record<MaskShape, number> = {
  rounded: 0,
  circle: 1,
  square: 2,
  rectangle: 3,
  full: 4,
};

const FRAME_KIND: Record<string, number> = {
  macos: 1,
  browser: 2,
  laptop: 3,
  phone: 4,
};

export interface MaskResolution {
  shape: MaskShape;
  previous: MaskShape;
  morph: number;
}

/** Resolve mask shape keyframes into a current/previous pair plus a morph. */
export function writeMaskResolution(
  out: MaskResolution,
  style: MaskStyle | undefined,
  time: number,
): MaskResolution {
  if (!style) {
    out.shape = 'rounded';
    out.previous = 'rounded';
    out.morph = 0;
    return out;
  }
  out.shape = style.shape;
  out.previous = style.shape;
  out.morph = 0;

  const frames = style.keyframes;
  if (!frames || frames.length === 0) return out;

  let previousShape: MaskShape = style.shape;
  for (const frame of frames) {
    const duration = Math.max(0, frame.duration ?? 0.4);
    if (time < frame.time) {
      out.shape = previousShape;
      out.previous = previousShape;
      out.morph = 0;
      return out;
    }
    if (duration > EPSILON && time < frame.time + duration) {
      out.previous = previousShape;
      out.shape = frame.shape;
      out.morph = applyEasing(frame.easing, (time - frame.time) / duration);
      return out;
    }
    previousShape = frame.shape;
  }

  out.shape = previousShape;
  out.previous = previousShape;
  out.morph = 0;
  return out;
}

export function maskKindIndex(shape: MaskShape): number {
  return MASK_KIND[shape] ?? 0;
}

export function deviceFrameIndex(type: string | undefined): number {
  if (!type) return 0;
  return FRAME_KIND[type] ?? 0;
}

/** Bezel thickness in project pixels, proportional to the layer size. */
export function framePadFor(frame: string | undefined, width: number, height: number): number {
  if (!frame) return 0;
  const shortSide = Math.min(width, height);
  const factor = frame === 'phone' ? 0.075 : frame === 'laptop' ? 0.06 : 0.045;
  return Math.max(6, shortSide * factor);
}

/**
 * Screen-space spotlight derived from the active zoom segment. Canonical
 * `ZoomSpotlight.radius` is a fraction of the visible viewport's short side and
 * `feather` is a fraction of that radius; both map to canvas pixels here.
 */
export function writeSpotlight(
  scene: Scene,
  spotlight: CameraState['spotlight'] | null,
  camera: Camera,
  canvasWidth: number,
  canvasHeight: number,
  focusX: number,
  focusY: number,
): void {
  const target = scene.spotlight;
  target.enabled = false;
  target.centerX = canvasWidth / 2;
  target.centerY = canvasHeight / 2;
  target.radius = 0;
  target.feather = 0;
  target.dim = 0;
  if (!spotlight) return;

  const dim = clamp(spotlight.intensity, 0, 1);
  if (dim <= 0.001) return;

  const shortSide = Math.min(canvasWidth, canvasHeight);
  const radius = clamp(spotlight.radius, 0, 1) * shortSide;
  if (radius <= 0.5) return;

  target.enabled = true;
  target.centerX = canvasWidth / 2 + (focusX - camera.centerX) * camera.scale;
  target.centerY = canvasHeight / 2 + (focusY - camera.centerY) * camera.scale;
  target.radius = radius;
  target.feather = Math.max(0.5, clamp(spotlight.feather, 0, 1) * radius);
  target.dim = dim;
}

export interface CrossfadeWindow {
  start: number;
  end: number;
  duration: number;
}

/**
 * Resolve the crossfade between two neighbours. `clip.crossfade` (the WS-1
 * contract) is an explicit overlap; legacy projects get a centred window from
 * matching `videoFadeOut`/`videoFadeIn` values when the clips touch.
 */
export function crossfadeWindow(previous: Clip, next: Clip): CrossfadeWindow | null {
  const overlap = previous.start + previous.duration - next.start;
  const declared = next.crossfade ?? 0;
  if (declared > EPSILON && overlap > EPSILON) {
    const duration = Math.min(declared, overlap, previous.duration, next.duration);
    if (duration > EPSILON) {
      const end = previous.start + previous.duration;
      return { start: end - duration, end, duration };
    }
  }

  if (Math.abs(overlap) <= 1e-4) {
    const duration = Math.min(
      previous.videoFadeOut,
      next.videoFadeIn,
      previous.duration * 0.5,
      next.duration * 0.5,
    );
    if (duration > EPSILON) {
      const cut = next.start;
      return { start: cut - duration / 2, end: cut + duration / 2, duration };
    }
  }
  return null;
}

/** Length of the crossfade between two neighbours, 0 when they hard-cut. */
export function crossfadeDuration(previous: Clip, next: Clip): number {
  return crossfadeWindow(previous, next)?.duration ?? 0;
}

function previousClip(track: Track, clip: Clip): Clip | undefined {
  const index = track.clips.indexOf(clip);
  return index > 0 ? track.clips[index - 1] : undefined;
}

function nextClip(track: Track, clip: Clip): Clip | undefined {
  const index = track.clips.indexOf(clip);
  return index >= 0 && index < track.clips.length - 1 ? track.clips[index + 1] : undefined;
}

/**
 * Opacity of a clip at `time`, including the shared crossfade windows. A
 * crossfade extends each clip by half its duration on both sides of the cut,
 * so clips stay visible outside their nominal range while blending.
 */
export function clipAlphaAt(track: Track, clip: Clip, time: number): number {
  const start = clip.start;
  const end = start + clip.duration;
  let visible = time >= start - EPSILON && time < end;
  let alpha = 1;

  const previous = previousClip(track, clip);
  if (previous) {
    const window = crossfadeWindow(previous, clip);
    if (window) {
      if (time >= window.start && time < window.end) {
        alpha *= smoothstep(window.start, window.end, time);
        visible = true;
      } else if (time < start) {
        visible = false;
      }
    }
  }

  const next = nextClip(track, clip);
  if (next) {
    const window = crossfadeWindow(clip, next);
    if (window) {
      if (time >= window.start && time < window.end) {
        alpha *= 1 - smoothstep(window.start, window.end, time);
        visible = true;
      } else if (time >= end) {
        visible = false;
      }
    } else if (time >= end) {
      visible = false;
    }
  }

  return visible ? clamp(alpha, 0, 1) : 0;
}

/** Full-frame fade from/to black contributed by a clip (crossfades excluded). */
export function clipBlackoutAt(track: Track, clip: Clip, time: number): number {
  const start = clip.start;
  const end = start + clip.duration;
  if (time < start || time >= end) return 0;

  let blackout = 0;
  const previous = previousClip(track, clip);
  const previousCrossfade = previous ? crossfadeWindow(previous, clip) : null;
  if (!previousCrossfade && clip.videoFadeIn > EPSILON) {
    blackout = Math.max(blackout, 1 - smoothstep(start, start + clip.videoFadeIn, time));
  }

  const next = nextClip(track, clip);
  const nextCrossfade = next ? crossfadeWindow(clip, next) : null;
  if (!nextCrossfade && clip.videoFadeOut > EPSILON) {
    blackout = Math.max(blackout, smoothstep(end - clip.videoFadeOut, end, time));
  }

  return blackout;
}

/** Top-most active clip whose keyframes drive the screen camera. */
export function selectCameraClip(project: Project, time: number): Clip | null {
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.muted) continue;
    for (const clip of track.clips) {
      const { scale, x, y } = clip.keyframes;
      if (!scale && !x && !y) continue;
      if (clipAlphaAt(track, clip, time) > 0) return clip;
    }
  }
  return null;
}

function writeBackground(scene: Scene, project: Project, time: number): void {
  const background = project.background;
  const target = scene.background;
  target.type = background.type;
  target.from = background.from;
  target.to = background.to;
  target.angle = (background.angle * Math.PI) / 180;
  target.preset = backgroundPresetIndex(background.preset);
  target.radial = background.gradient === 'radial';
  const isMedia = background.type === 'image' || background.type === 'video';
  target.assetId = isMedia ? (background.assetId ?? background.url ?? null) : null;
  target.sourceTime =
    background.type === 'video' && background.duration && background.duration > 0
      ? time % background.duration
      : 0;
  target.blur = clamp(background.blur ?? 0, 0, 100);
}

/**
 * Project-space placement for one clip: transform (with keyframes), composition
 * padding, then the camera. Shared by the renderer and the selection model so
 * handles always sit exactly on the rendered pixels.
 */
function writePlacement(
  out: ClipPlacement,
  clip: Clip,
  time: number,
  useKeyframes: boolean,
  padding: number | undefined,
  camera: Camera,
  canvasWidth: number,
  canvasHeight: number,
): number {
  const transform = clip.transform;
  const baseScale =
    useKeyframes && clip.keyframes.scale
      ? Math.max(EPSILON, evaluateKeyframes(clip.keyframes.scale, time, transform.scale, 'log'))
      : transform.scale;

  const topLeftX =
    useKeyframes && clip.keyframes.x
      ? evaluateKeyframes(clip.keyframes.x, time, transform.x, 'linear')
      : transform.x;
  const topLeftY =
    useKeyframes && clip.keyframes.y
      ? evaluateKeyframes(clip.keyframes.y, time, transform.y, 'linear')
      : transform.y;

  const width = Math.max(1, transform.width * baseScale);
  const height = Math.max(1, transform.height * baseScale);
  const centerX = topLeftX + transform.width / 2;
  const centerY = topLeftY + transform.height / 2;

  out.x = centerX - width / 2;
  out.y = centerY - height / 2;
  out.width = width;
  out.height = height;
  out.rotation = (transform.rotation * Math.PI) / 180;
  out.opacity = clamp(transform.opacity, 0, 1);
  out.radius = Math.max(0, transform.radius * baseScale);

  // Padding scales the content around the canvas centre before the camera.
  const pad = paddingScale(padding);
  if (pad !== 1) {
    const pivotX = canvasWidth / 2;
    const pivotY = canvasHeight / 2;
    out.x = pivotX + (out.x - pivotX) * pad;
    out.y = pivotY + (out.y - pivotY) * pad;
    out.width *= pad;
    out.height *= pad;
    out.radius *= pad;
  }

  // Camera: zoom around the focus point, keeping the canvas centre fixed.
  const cameraScale = camera.scale;
  const layerCenterX = out.x + out.width / 2;
  const layerCenterY = out.y + out.height / 2;
  const mappedX = canvasWidth / 2 + (layerCenterX - camera.centerX) * cameraScale;
  const mappedY = canvasHeight / 2 + (layerCenterY - camera.centerY) * cameraScale;
  out.width *= cameraScale;
  out.height *= cameraScale;
  out.x = mappedX - out.width / 2;
  out.y = mappedY - out.height / 2;
  out.radius *= cameraScale;

  return baseScale * pad * cameraScale;
}

function writeLayer(
  layer: SceneLayer,
  clip: Clip,
  time: number,
  useKeyframes: boolean,
  padding: number | undefined,
  camera: Camera,
  canvasWidth: number,
  canvasHeight: number,
  maskScratch: MaskResolution,
): void {
  const transformScale = writePlacement(
    layer,
    clip,
    time,
    useKeyframes,
    padding,
    camera,
    canvasWidth,
    canvasHeight,
  );

  layer.id = clip.id;
  layer.assetId = clip.mediaId ?? clip.id;
  layer.sourceTime = clip.kind === 'image' ? 0 : Math.max(0, timelineToSource(clip, time));
  layer.cropX = clip.crop ? clamp(clip.crop.x, 0, 1) : 0;
  layer.cropY = clip.crop ? clamp(clip.crop.y, 0, 1) : 0;
  layer.cropWidth = clip.crop ? clamp(clip.crop.width, 0, 1) : 1;
  layer.cropHeight = clip.crop ? clamp(clip.crop.height, 0, 1) : 1;

  const shortSide = Math.min(layer.width, layer.height);
  layer.shadowOpacity = clamp(clip.shadow?.opacity ?? 0.35, 0, 1);
  layer.shadowBlur = Math.max(0, clip.shadow?.blur ?? Math.min(80, shortSide * 0.06));
  layer.shadowOffsetY = clip.shadow?.offsetY ?? shortSide * 0.02;

  const mask = clip.mask;
  const resolution = writeMaskResolution(maskScratch, mask, time);
  layer.maskKind = maskKindIndex(resolution.shape);
  layer.maskNextKind = maskKindIndex(resolution.previous);
  layer.maskMorph = resolution.morph;
  layer.maskRadius =
    mask?.radius !== undefined
      ? mask.radius * transformScale
      : resolution.shape === 'square'
        ? shortSide * 0.18
        : layer.radius;
  layer.maskFeather = Math.max(0.75, (mask?.feather ?? 1.5) * transformScale);
  layer.borderWidth = Math.max(0, (mask?.borderWidth ?? 0) * transformScale);
  layer.borderColor = mask?.borderColor ?? '#ffffff';
  layer.frame = deviceFrameIndex(clip.frame?.type);
  layer.framePad = framePadFor(clip.frame?.type, layer.width, layer.height);
  layer.frameColor = clip.frame?.color ?? '#0b0f14';
  layer.matte = clip.kind === 'webcam' && (clip.effects.matte ?? false);
  layer.matteSoftness = clamp(clip.effects.matteSoftness ?? 0.35, 0, 1);
  layer.cursorStyle = clip.effects.cursorStyle ?? 'precise';
  layer.cursorSize = clamp(clip.effects.cursorSize ?? 1, 0.2, 4);
}

/** Find a visible layer by clip id. Returns null while the clip is hidden. */
export function findSceneLayer(scene: Scene, clipId: string): SceneLayer | null {
  for (let index = 0; index < scene.layerCount; index += 1) {
    const layer = scene.layers[index];
    if (layer?.id === clipId) return layer;
  }
  return null;
}

/** Copy the transform model WS-6 needs out of a rendered layer. */
export function writeSceneLayerPlacement(out: ClipPlacement, layer: SceneLayer): ClipPlacement {
  out.x = layer.x;
  out.y = layer.y;
  out.width = layer.width;
  out.height = layer.height;
  out.rotation = layer.rotation;
  out.radius = layer.radius;
  out.opacity = layer.opacity;
  return out;
}

interface CameraResolution {
  source: Clip | null;
  spotlight: CameraState['spotlight'] | null;
  focusX: number;
  focusY: number;
}

function createCameraState(): CameraState {
  return {
    scale: 1,
    cx: 0.5,
    cy: 0.5,
    velocity: 0,
    spotlight: { intensity: 0, radius: 0, feather: 0 },
  };
}

/**
 * Reusable scene assembler. `build` mutates the returned scene and layer pool,
 * so the preview/export loops do not allocate per frame.
 */
export class SceneBuilder {
  private readonly layers: SceneLayer[] = [];
  private readonly scene: Scene = {
    width: 1,
    height: 1,
    time: 0,
    background: {
      type: 'color',
      from: '#000000',
      to: '#000000',
      angle: 0,
      preset: -1,
      radial: false,
      assetId: null,
      sourceTime: 0,
      blur: 0,
    } satisfies SceneBackground,
    layers: this.layers,
    layerCount: 0,
    blackout: 0,
    motionBlur: 0,
    cursorEnabled: false,
    camera: identityCamera(),
    spotlight: {
      enabled: false,
      centerX: 0,
      centerY: 0,
      radius: 0,
      feather: 0,
      dim: 0,
    },
  };

  private readonly maskScratch: MaskResolution = {
    shape: 'rounded',
    previous: 'rounded',
    morph: 0,
  };
  private readonly zoomState: CameraState = createCameraState();
  private readonly previousZoomState: CameraState = createCameraState();
  private readonly cameraResolution: CameraResolution = {
    source: null,
    spotlight: null,
    focusX: 0,
    focusY: 0,
  };

  private layerSlot(index: number): SceneLayer {
    let layer = this.layers[index];
    if (!layer) {
      layer = {
        id: '',
        assetId: '',
        sourceTime: 0,
        x: 0,
        y: 0,
        width: 1,
        height: 1,
        rotation: 0,
        opacity: 1,
        radius: 0,
        cropX: 0,
        cropY: 0,
        cropWidth: 1,
        cropHeight: 1,
        shadowOpacity: 0,
        shadowBlur: 0,
        shadowOffsetY: 0,
        maskKind: 0,
        maskNextKind: 0,
        maskMorph: 0,
        maskRadius: 0,
        maskFeather: 1.5,
        borderWidth: 0,
        borderColor: '#ffffff',
        frame: 0,
        framePad: 0,
        frameColor: '#0b0f14',
        matte: false,
        matteSoftness: 0.35,
        cursorStyle: 'precise',
        cursorSize: 1,
      };
      this.layers[index] = layer;
    }
    return layer;
  }

  /**
   * Resolve the camera once per frame. Priority: explicit camera, canonical
   * `project.zooms` (via `cameraAt`), keyframed clip, identity.
   */
  private resolveCamera(project: Project, time: number, options?: BuildSceneOptions): void {
    const scene = this.scene;
    const canvasWidth = scene.width;
    const canvasHeight = scene.height;
    const resolution = this.cameraResolution;
    resolution.source = null;
    resolution.spotlight = null;
    resolution.focusX = canvasWidth / 2;
    resolution.focusY = canvasHeight / 2;

    if (options?.camera) {
      const source = options.camera;
      scene.camera.scale = Math.max(EPSILON, source.scale);
      scene.camera.centerX = source.centerX;
      scene.camera.centerY = source.centerY;
      scene.camera.velocityX = source.velocityX;
      scene.camera.velocityY = source.velocityY;
      scene.camera.velocityScale = source.velocityScale;
      resolution.focusX = source.centerX;
      resolution.focusY = source.centerY;
      return;
    }

    const zooms = project.zooms;
    if (zooms && zooms.length > 0) {
      const frameSeconds = 1 / Math.max(1, project.canvas.fps);
      const previousTime = time > 0 ? Math.max(0, time - frameSeconds) : undefined;
      writeZoomCamera(
        scene.camera,
        this.zoomState,
        this.previousZoomState,
        zooms,
        time,
        canvasWidth,
        canvasHeight,
        previousTime,
      );
      resolution.spotlight = this.zoomState.spotlight;
      resolution.focusX = this.zoomState.cx * canvasWidth;
      resolution.focusY = this.zoomState.cy * canvasHeight;
      return;
    }

    if (options?.useKeyframeCamera === false) {
      writeCamera(scene.camera, undefined, time, canvasWidth, canvasHeight);
      resolution.focusX = scene.camera.centerX;
      resolution.focusY = scene.camera.centerY;
      return;
    }

    const source = selectCameraClip(project, time);
    const frameSeconds = 1 / Math.max(1, project.canvas.fps);
    const previousTime = time > 0 ? Math.max(0, time - frameSeconds) : undefined;
    writeCamera(scene.camera, source?.keyframes, time, canvasWidth, canvasHeight, previousTime);
    resolution.source = source;
    resolution.focusX = scene.camera.centerX;
    resolution.focusY = scene.camera.centerY;
  }

  build(project: Project, time: number, options?: BuildSceneOptions): Scene {
    const scene = this.scene;
    const canvasWidth = Math.max(1, project.canvas.width);
    const canvasHeight = Math.max(1, project.canvas.height);
    scene.width = canvasWidth;
    scene.height = canvasHeight;
    scene.time = time;
    scene.layerCount = 0;
    scene.blackout = 0;
    scene.motionBlur = 0;
    scene.cursorEnabled = false;

    writeBackground(scene, project, time);
    this.resolveCamera(project, time, options);

    const resolution = this.cameraResolution;
    writeSpotlight(
      scene,
      resolution.spotlight,
      scene.camera,
      canvasWidth,
      canvasHeight,
      resolution.focusX,
      resolution.focusY,
    );

    const padding = project.background.padding;
    let count = 0;
    // Track order is top-most first; draw bottom-most first for correct alpha.
    for (let trackIndex = project.tracks.length - 1; trackIndex >= 0; trackIndex -= 1) {
      const track = project.tracks[trackIndex];
      if (track?.kind !== 'video' || track.muted) continue;
      for (const clip of track.clips) {
        if (clip.kind === 'audio') continue;
        const alpha = clipAlphaAt(track, clip, time);
        if (alpha <= 0) continue;
        const layer = this.layerSlot(count);
        writeLayer(
          layer,
          clip,
          time,
          clip !== resolution.source,
          padding,
          scene.camera,
          canvasWidth,
          canvasHeight,
          this.maskScratch,
        );
        layer.opacity = clamp(layer.opacity * alpha, 0, 1);
        if (layer.opacity <= 0) continue;
        if (clip.effects.cursor) scene.cursorEnabled = true;
        scene.blackout = Math.max(scene.blackout, clipBlackoutAt(track, clip, time));
        scene.motionBlur = Math.max(scene.motionBlur, clamp(clip.effects.motionBlur, 0, 1));
        count += 1;
      }
    }

    scene.layerCount = count;
    return scene;
  }
}

/** Convenience wrapper; the preview and exporter reuse a `SceneBuilder`. */
export function buildScene(project: Project, time: number, options?: BuildSceneOptions): Scene {
  return new SceneBuilder().build(project, time, options);
}

/**
 * Transform model for WS-6 selection/gestures. Pass a reusable `SceneBuilder`
 * to keep this allocation-free per frame; the returned rect is in project
 * pixels (map it through `Viewport` for CSS coordinates).
 */
export function writeClipPlacement(
  out: ClipPlacement,
  project: Project,
  clipId: string,
  time: number,
  options?: BuildSceneOptions,
  builder?: SceneBuilder,
): boolean {
  const scene = (builder ?? new SceneBuilder()).build(project, time, options);
  const layer = findSceneLayer(scene, clipId);
  if (!layer) return false;
  writeSceneLayerPlacement(out, layer);
  return true;
}
