import type { Background, Easing, Project } from '@/state/schema';

/** Maps project pixels to a preview canvas, in CSS pixels. */
export interface Viewport {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/** Screen-space camera driven by timeline keyframes. */
export interface Camera {
  scale: number;
  /** Focus point in project pixels. */
  centerX: number;
  centerY: number;
  /** Project pixels per second. */
  velocityX: number;
  velocityY: number;
  /** d(log scale)/dt, per second. */
  velocityScale: number;
}

/**
 * The media engine plugs into the renderer here. `sourceTime` is already in
 * source-media seconds; return null while a frame is not decoded yet.
 */
export interface FrameSource {
  getFrame: (assetId: string, sourceTime: number) => TexImageSource | null;
  /**
   * Optional stable identity for the decoded frame. When provided, the
   * compositor skips the GPU upload while the key is unchanged.
   */
  frameKey?: (assetId: string, sourceTime: number) => string | number;
}

export interface SceneLayer {
  /** Clip id, used for texture cache identity and debugging. */
  id: string;
  assetId: string;
  sourceTime: number;
  /** Project-space rect after transform, padding and camera. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Radians. */
  rotation: number;
  opacity: number;
  /** Project pixels at the current scale. */
  radius: number;
  /** Normalized crop inside the source, 0..1. */
  cropX: number;
  cropY: number;
  cropWidth: number;
  cropHeight: number;
  shadowOpacity: number;
  /** Project pixels. */
  shadowBlur: number;
  shadowOffsetY: number;
  /** 0 = default rounded rect, 1 = circle, 2 = rounded square, 3 = rect, 4 = full. */
  maskKind: number;
  maskNextKind: number;
  /** 0..1 blend from maskNextKind to maskKind. */
  maskMorph: number;
  maskRadius: number;
  maskFeather: number;
  borderWidth: number;
  borderColor: string;
  /** 0 = none, 1 = macOS window, 2 = browser, 3 = laptop, 4 = phone. */
  frame: number;
  framePad: number;
  frameColor: string;
}

export interface SceneBackground {
  type: Background['type'];
  from: string;
  to: string;
  /** Radians. */
  angle: number;
  /** -1 when no animated preset is active, otherwise 0..5. */
  preset: number;
  radial: boolean;
  /** Resolved through the frame source; null for procedural backgrounds. */
  assetId: string | null;
  sourceTime: number;
  /** 0..100. */
  blur: number;
}

export interface SceneSpotlight {
  enabled: boolean;
  /** Canvas-space centre in project pixels. */
  centerX: number;
  centerY: number;
  radiusX: number;
  radiusY: number;
  feather: number;
  /** 0..1, already multiplied by the zoom envelope. */
  dim: number;
  /** 0 = rounded rect, 1 = circle. */
  shape: number;
}

export interface Scene {
  /** Project canvas size in pixels. */
  width: number;
  height: number;
  /** Timeline time in seconds (used by animated background presets). */
  time: number;
  background: SceneBackground;
  layers: SceneLayer[];
  layerCount: number;
  /** Full-frame fade to/from black, 0..1. */
  blackout: number;
  /** Scaled by the active clip's `effects.motionBlur`. */
  motionBlur: number;
  camera: Camera;
  spotlight: SceneSpotlight;
}

/** Spotlight parameters, optionally attached to a zoom segment. */
export interface SpotlightSettings {
  enabled?: boolean;
  /** 0..1 darkening outside the focus region. */
  dim?: number;
  /** Fraction of the canvas short side. */
  radius?: number;
  /** Fraction of the canvas short side. */
  feather?: number;
  shape?: 'rect' | 'circle';
}

/**
 * Structural contract for WS-7 zoom segments. The renderer accepts any object
 * with this shape through `project.zooms`; no compile-time dependency.
 */
export interface ZoomSegmentLike {
  start: number;
  end: number;
  scale: number;
  /** Flat focus in project pixels (custom segments). */
  focusX?: number;
  focusY?: number;
  /** Normalized focus used by the canonical `ZoomSegment`. */
  focus?: { x: number; y: number; mode?: string };
  rampIn?: number;
  rampOut?: number;
  easing?: Easing;
  ease?: string;
  spotlight?: SpotlightSettings;
}

/** `Project.zooms` is canonical (`ZoomSegment`); only the global spotlight is local. */
export type RenderProject = Project & { spotlight?: SpotlightSettings };

export interface BuildSceneOptions {
  /** Explicit camera; when omitted the active keyframed clip drives it. */
  camera?: Camera;
  /** Disable deriving the camera from clip keyframes. */
  useKeyframeCamera?: boolean;
}

export interface RenderOptions extends BuildSceneOptions {
  /** Project → canvas mapping in CSS pixels; defaults to 1:1. */
  viewport?: Viewport;
  /**
   * Already-smoothed pointer in normalized canvas coordinates (0..1), used by
   * blur blocks with `follow: 'cursor'`. The renderer never smooths it again.
   */
  cursor?: { x: number; y: number };
}

export function identityCamera(defaultCenterX = 0, defaultCenterY = 0): Camera {
  return {
    scale: 1,
    centerX: defaultCenterX,
    centerY: defaultCenterY,
    velocityX: 0,
    velocityY: 0,
    velocityScale: 0,
  };
}
