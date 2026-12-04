/**
 * Public types for the auto-edit engine. Everything here is plain data so a plan can be
 * serialized, diffed, edited and re-sampled without touching React or the project store.
 *
 * All horizontal/vertical coordinates are normalized to the captured surface:
 * (0,0) is the top-left corner and (1,1) the bottom-right corner.
 */

import type { CursorShape, KeyModifiers, MouseButton } from '../telemetry/types';

export interface Point {
  x: number;
  y: number;
}

/** Normalized axis-aligned rectangle. */
export interface Bounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CameraPose {
  /** Zoom factor, 1 = whole frame. */
  scale: number;
  /** Viewport centre, normalized. */
  cx: number;
  cy: number;
}

export interface CameraKeyframe extends CameraPose {
  /** Source seconds. */
  t: number;
}

/**
 * Editable zoom block on the Effects lane. `start`/`end` are the ramp boundaries; the camera
 * ramps up at `start` and back to 1x at `end`. Every value is source seconds / normalized.
 */
export type ZoomFocusMode = 'auto' | 'fixed';

export interface ZoomFocus {
  /** `auto` follows the smoothed cursor; `fixed` stays on (x, y). */
  mode: ZoomFocusMode;
  x: number;
  y: number;
}

export interface ZoomSpotlight {
  enabled: boolean;
  /** Maximum dim outside the spotlight, 0..1. */
  dim: number;
  /** Radius as a fraction of the visible viewport's short side. */
  radius: number;
  /** Edge softness, 0..1 of the radius. */
  feather: number;
}

export type ZoomEase = 'linear' | 'easeInOut' | 'spring';

export interface ZoomSegment {
  id: string;
  start: number;
  end: number;
  /** Target zoom, 1..maxScale. */
  scale: number;
  /** Click-cluster anchor and focus behaviour. */
  focus: ZoomFocus;
  /** Optional dimmed surround; intensity ramps with the zoom envelope. */
  spotlight?: ZoomSpotlight;
  /** Defaults to `spring` (critically damped). */
  ease?: ZoomEase;
  /** Ramp-up duration in seconds; defaults to a scale-derived value inside the block. */
  rampIn?: number;
  /** Ramp-down duration in seconds; defaults to a span-derived value inside the block. */
  rampOut?: number;
  /** Auto-generated hint: number of clicks behind the block. */
  clicks?: number;
  /** Auto-generated hint: click bbox before fitting, normalized. */
  focusWidth?: number;
  focusHeight?: number;
}

export interface ZoomPlan {
  /** Authoring regions, sorted and non-overlapping. */
  segments: ZoomSegment[];
  /** Sampled camera, ready for preview and export. */
  keyframes: CameraKeyframe[];
  /** Content duration the plan was built for. */
  duration: number;
}

export interface CameraSpotlightState {
  /** 0..1, already multiplied by the zoom envelope. */
  intensity: number;
  radius: number;
  feather: number;
}

/** Full camera sample, including pan velocity and spotlight, for one frame. */
export interface CameraState extends CameraPose {
  /** Pan speed in normalized units per second; 0 for a fixed focus. */
  velocity: number;
  spotlight: CameraSpotlightState;
}

export interface CursorSample {
  x: number;
  y: number;
  /** Spring velocity in normalized units per second. */
  vx: number;
  vy: number;
  /** Isotropic speed in normalized units per second. */
  speed: number;
  visible: boolean;
  shape: CursorShape;
}

export interface ClickEffect {
  /** Press time, source seconds. */
  t: number;
  x: number;
  y: number;
  button: MouseButton;
  /** Squash amplitude, 0..1. */
  squash: number;
  /** Seconds. */
  squashDuration: number;
  /** Seconds. */
  ringDuration: number;
  /** Release time when a matching `up` event exists. */
  releaseT?: number;
}

/**
 * Minimalist cursor theme, rendered procedurally by the compositor.
 *
 * - `precise`: crisp graphite arrow with a bone outline.
 * - `soft`: soft bone dot with a translucent graphite halo.
 * - `outline`: hollow bone arrow/ring outline only.
 */
export type CursorStyle = 'precise' | 'soft' | 'outline';

export const CURSOR_STYLES: readonly CursorStyle[] = ['precise', 'soft', 'outline'];

export const DEFAULT_CURSOR_STYLE: CursorStyle = 'precise';

/** One frame of resolved cursor overlay data, ready for `RenderOptions.cursor`. */
export interface CursorOverlaySample {
  /** Hotspot in normalized source coordinates (0..1). */
  x: number;
  y: number;
  /** Screen clip whose crop/rect maps `x/y`; set from `CursorOverlayOptions.clipId`. */
  clipId?: string;
  visible: boolean;
  /** 0..1; fades to 0 while the cursor is idle or hidden. */
  opacity: number;
  style: CursorStyle;
  shape: CursorShape;
  /** Multiplier of the base sprite size (3.6 ≈ 98 px arrow at 1080p). */
  size: number;
  /** Directional motion blur gated by pointer speed. */
  blurActive: boolean;
  /** Radians, 0 = right, positive = down. */
  blurAngle: number;
  /** 0..1. */
  blurStrength: number;
  /** Normalized units. */
  blurLength: number;
  /** Expanding click ring, active inside the ring duration. */
  rippleActive: boolean;
  rippleX: number;
  rippleY: number;
  /** 0..1 across the ring duration. */
  rippleProgress: number;
  /** 0..1 ring alpha envelope. */
  rippleOpacity: number;
}

export interface CursorBlur {
  active: boolean;
  /** Direction of travel in radians (0 = right, positive = down). */
  angle: number;
  /** Suggested directional blur length in normalized units. */
  length: number;
  /** 0..1 strength for the shader. */
  strength: number;
  taps: number;
}

/** A speech range in source seconds, either a tuple or an object. */
export type SpeechSpan = readonly [number, number] | { start: number; end: number };

export interface SpeedSegment {
  id: string;
  start: number;
  end: number;
  /** Constant playback rate inside the segment (4x–8x by default). */
  speed: number;
  /** Seconds of eased ramp on each side, measured in source time. */
  rampIn: number;
  rampOut: number;
}

/**
 * Pure source-time ↔ output-time mapping. `sourceToOutput` is monotonic; `outputToSource`
 * inverts it. Preview, export and audio all use the same map so they never drift.
 */
export interface SpeedMap {
  segments: SpeedSegment[];
  /** Source duration. */
  totalDuration: number;
  /** Output duration after speed-up. */
  outputDuration: number;
  speedAt(t: number): number;
  sourceToOutput(t: number): number;
  outputToSource(t: number): number;
}

export type KeystrokeKind = 'shortcut' | 'typing' | 'key';

export interface KeystrokeChip {
  id: string;
  /** Source seconds. */
  start: number;
  end: number;
  /** Display text, e.g. `Ctrl+Shift+P`, `hello`, `Enter`. */
  text: string;
  kind: KeystrokeKind;
  /** Individual key labels (one entry per keystroke for typing). */
  keys: string[];
  modifiers: KeyModifiers;
  /** Number of keystrokes merged into the chip. */
  keyCount: number;
}

export interface ReframeKeyframe {
  /** Source seconds. */
  t: number;
  /** Crop centre, normalized. */
  cx: number;
  cy: number;
  /** Crop size, normalized. */
  w: number;
  h: number;
}
