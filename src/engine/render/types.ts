import type { CursorStyle } from '@/engine/autoedit/types';
import type { CursorShape } from '@/engine/telemetry/types';
import type { Background } from '@/state/schema';
import type { CaptionTheme } from '../captions/style';

/** Maps project pixels to a preview canvas, in CSS pixels. */
export interface Viewport {
  offsetX: number;
  offsetY: number;
  scale: number;
}

/** Screen-space camera driven by timeline keyframes or auto-edit zoom blocks. */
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
 * Structural subset of `FrameLease` from `engine/media`. Keeping it structural
 * means the renderer never imports mediabunny or the media engine runtime.
 */
export interface FrameLeaseLike {
  readonly image: VideoFrame | ImageBitmap;
  /** Presentation timestamp of the decoded frame, in source seconds. */
  readonly timestamp: number;
  /** Duration of the decoded frame, in seconds; `0` for still images. */
  readonly duration: number;
  release(): void;
}

/** The frame API the preview/export adapter consumes. */
export interface FrameLeaseProvider {
  getFrameLease(assetId: string, sourceTime: number): Promise<FrameLeaseLike>;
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
  frameKey?: (assetId: string, sourceTime: number) => string | number | undefined;
}

/** Project-space placement of one visible clip, after transform and camera. */
export interface ClipPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Radians. */
  rotation: number;
  /** Project pixels at the current scale. */
  radius: number;
  opacity: number;
}

export interface SceneLayer extends ClipPlacement {
  /** Clip id, used for texture cache identity and debugging. */
  id: string;
  assetId: string;
  sourceTime: number;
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
  /** Webcam clips with `effects.matte` enabled sample an alpha mask. */
  matte: boolean;
  /** 0..1 edge softness from `effects.matteSoftness`. */
  matteSoftness: number;
  /** Minimalist cursor theme stored on the clip (`effects.cursorStyle`). */
  cursorStyle: CursorStyle;
  /** Cursor size multiplier stored on the clip (`effects.cursorSize`). */
  cursorSize: number;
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
  /** Canvas pixels. */
  radius: number;
  /** Canvas pixels. */
  feather: number;
  /** 0..1, already multiplied by the zoom envelope. */
  dim: number;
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
  /** True when a visible clip asks for the synthetic cursor (`effects.cursor`). */
  cursorEnabled: boolean;
  camera: Camera;
  spotlight: SceneSpotlight;
}

/**
 * One frame of synthetic cursor data. `autoedit`'s `CursorOverlay.sample(t)` returns this shape;
 * add `clipId` so the compositor maps normalized telemetry through that clip's crop and transform.
 */
export interface RenderCursor {
  /** Hotspot in normalized source coordinates (0..1), top-left origin. */
  x: number;
  y: number;
  /**
   * Clip whose placed rect/crop the normalized position belongs to. Omit to treat `x/y` as
   * normalized project-canvas coordinates.
   */
  clipId?: string;
  /** Draw even when no visible clip has `effects.cursor`. Defaults to the scene flag. */
  force?: boolean;
  /** Defaults to true. */
  visible?: boolean;
  /** 0..1; defaults to 1. */
  opacity?: number;
  /** Minimalist theme; defaults to `precise`. */
  style?: CursorStyle;
  /** Semantic shape; defaults to `arrow`. */
  shape?: CursorShape;
  /** Sprite size multiplier; defaults to the theme's arrow size (3.6 ≈ 98 px at 1080p). */
  size?: number;
  /** Directional blur gated by pointer speed. */
  blurActive?: boolean;
  /** Radians, 0 = right, positive = down. */
  blurAngle?: number;
  /** 0..1. */
  blurStrength?: number;
  /** Blur length in normalized screen units. */
  blurLength?: number;
  /** Expanding click ring. */
  rippleActive?: boolean;
  rippleX?: number;
  rippleY?: number;
  /** 0..1 across the ripple duration. */
  rippleProgress?: number;
  /** 0..1 ring alpha. */
  rippleOpacity?: number;
}

/** Low-resolution person alpha produced by the webcam matte pipeline. */
export interface MatteFrame {
  width: number;
  height: number;
  /** Row-major alpha values in `0..255`, `width * height` entries. */
  alpha: Uint8Array;
}

/**
 * Synchronous mask lookup used by the compositor. `sourceTime` is already in
 * source-media seconds. Return `null` while the mask is not ready; the layer
 * renders unmasked instead of stalling.
 */
export type MatteSource = (clipId: string, sourceTime: number) => MatteFrame | null;

export interface BuildSceneOptions {
  /** Explicit camera; when supplied it overrides zooms and clip keyframes. */
  camera?: Camera;
  /** Disable deriving the camera from clip keyframes. */
  useKeyframeCamera?: boolean;
}

export interface RenderOptions extends BuildSceneOptions {
  /** Project → canvas mapping in CSS pixels; defaults to 1:1. */
  viewport?: Viewport;
  /**
   * Synthetic cursor overlay plus the already-smoothed pointer used by blur blocks with
   * `follow: 'cursor'`. Build it with `CursorOverlay.sample(t)` from `engine/autoedit`; preview and
   * export share the same values. Passing `clipId` maps normalized telemetry through that clip's
   * crop/transform before the camera and viewport are applied.
   */
  cursor?: RenderCursor;
  /** Burn `project.captions` into the frame. Defaults to true. */
  captions?: boolean;
  /** Multiplies authored caption sizes (1 = authored size). */
  captionScale?: number;
  /** Palette for burned-in captions; defaults to `DEFAULT_CAPTION_THEME`. */
  captionTheme?: CaptionTheme;
  /** Burn `project.keystrokes` into the frame. Defaults to true. */
  keystrokes?: boolean;
  /** Multiplies authored keystroke chip sizes (1 = authored size). */
  keystrokeScale?: number;
  /** Webcam alpha masks. Missing entries render the unmasked frame. */
  matteSource?: MatteSource;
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
