import { produce } from 'immer';
import type { CursorStyle, KeystrokeChip, ZoomSegment } from '@/engine/autoedit/types';

export type {
  CursorStyle,
  KeystrokeChip,
  KeystrokeKind,
  ZoomEase,
  ZoomFocusMode,
  ZoomSegment,
  ZoomSpotlight,
} from '@/engine/autoedit/types';

export const PROJECT_VERSION = 1;

export type TrackKind = 'video' | 'audio';
export type ClipKind = 'screen' | 'webcam' | 'video' | 'image' | 'audio';
export type Easing = 'linear' | 'easeInOut';
/** Shader-rendered animated gradient backgrounds. */
export type GradientPreset = 'aurora' | 'mesh' | 'waves' | 'plasma' | 'sunset' | 'silk';

export interface Keyframe<T = number> {
  /** Seconds on the timeline. */
  time: number;
  value: T;
  easing?: Easing;
}

export interface CropRect {
  /** Normalized crop inside the source media, 0..1. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Transform {
  /** Top-left corner in project pixels (1920x1080 by default). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Uniform scale applied around the layer centre. */
  scale: number;
  rotation: number;
  opacity: number;
  radius: number;
}

export interface Shadow {
  /** 0..1. Omitted uses a size-derived default (0.35) for visual clips. */
  opacity?: number;
  /** Penumbra radius in project pixels. */
  blur?: number;
  /** Vertical offset in project pixels. */
  offsetY?: number;
}

export interface ClipEffects {
  /** Bake a custom cursor overlay for screen recordings. */
  cursor: boolean;
  /** Minimalist cursor theme; defaults to `precise`. Additive for older projects. */
  cursorStyle?: CursorStyle;
  /** Cursor size multiplier (1 = theme default). */
  cursorSize?: number;
  /** Hide the cursor after this many seconds without pointer input. */
  cursorIdleHide?: number;
  /** 0..1, adds directional blur while the layer moves. */
  motionBlur: number;
  /** Remove the webcam background with the on-device matte. Optional; defaults to off. */
  matte?: boolean;
  /** 0..1 matte edge softness. Optional; defaults to 0.35. */
  matteSoftness?: number;
}

/** Shape of a webcam (or any layer) mask. */
export type MaskShape = 'rounded' | 'circle' | 'square' | 'rectangle' | 'full';

export interface MaskKeyframe {
  /** Seconds on the timeline. */
  time: number;
  shape: MaskShape;
  /** Transition duration from the previous shape, in seconds (default 0.4). */
  duration?: number;
  easing?: Easing;
}

export interface MaskStyle {
  shape: MaskShape;
  /** Corner radius in project pixels (square/rounded shapes). */
  radius?: number;
  /** Edge softness in project pixels. */
  feather?: number;
  borderWidth?: number;
  borderColor?: string;
  /** Shape transitions; each entry morphs from the previous shape. */
  keyframes?: MaskKeyframe[];
}

export type DeviceFrameKind = 'macos' | 'browser' | 'laptop' | 'phone';

export interface DeviceFrame {
  type: DeviceFrameKind;
  /** Bezel colour; defaults to the dark editor chrome. */
  color?: string;
}

export interface Clip {
  id: string;
  name: string;
  kind: ClipKind;
  /** Start time on the timeline, in seconds. */
  start: number;
  /** Visible duration, in seconds. */
  duration: number;
  /** Offset into the source media, in seconds. */
  sourceIn: number;
  /** Key into the media store (OPFS/IndexedDB). */
  mediaId?: string;
  transform: Transform;
  keyframes: {
    scale?: Keyframe[];
    x?: Keyframe[];
    y?: Keyframe[];
  };
  volume: number;
  /** Seconds of audio ramp at each end. */
  fadeIn: number;
  fadeOut: number;
  /** Seconds of fade from/to black at each end. */
  videoFadeIn: number;
  videoFadeOut: number;
  /**
   * Seconds of overlap with the previous clip on the same track (a crossfade).
   * When set, this clip starts earlier than the previous clip ends.
   */
  crossfade?: number;
  muted: boolean;
  effects: ClipEffects;
  /** Optional soft drop shadow override; renderer derives one when omitted. */
  shadow?: Shadow;
  /** Optional normalized crop of the source media (defaults to the full frame). */
  crop?: CropRect;
  /** Optional shape mask, primarily for the webcam layer. */
  mask?: MaskStyle;
  /** Optional device chrome drawn around a screen clip. */
  frame?: DeviceFrame;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  muted: boolean;
  locked: boolean;
  /** Sorted by `start`; video tracks are listed top-most first. */
  clips: Clip[];
}

export interface Background {
  type: 'gradient' | 'color' | 'image' | 'video';
  from: string;
  to: string;
  angle: number;
  url?: string;
  /** Dual-Kawase blur strength for image/video backgrounds, 0..100. */
  blur: number;
  /** `linear` (default) or `radial` gradient. */
  gradient?: 'linear' | 'radial';
  /** Animated shader preset used when `type` is `gradient`. */
  preset?: GradientPreset;
  /** Asset id resolved through the renderer frame source (falls back to `url`). */
  assetId?: string;
  /** Loop duration for video backgrounds, in seconds. */
  duration?: number;
  /** Composition padding 0..100 (content is inset by `1 - padding/100*0.4`). */
  padding?: number;
}

/** How a timeline blur block decides where its centre sits. */
export type BlurFollowMode = 'fixed' | 'cursor' | 'zoom';

/**
 * A timeline-level blur / redaction region. Coordinates are normalized to the
 * project canvas so the same block renders identically at preview and export
 * resolution. `follow` only changes the centre: `'zoom'` tracks the active zoom
 * focus and `'cursor'` tracks the smoothed pointer a renderer supplies.
 */
export interface BlurBlock {
  id: string;
  /** Start time on the timeline, in seconds. */
  start: number;
  /** Visible duration, in seconds. */
  duration: number;
  /** Normalized centre, 0..1 on each canvas axis. */
  x: number;
  y: number;
  /** Normalized size as a fraction of the canvas width/height, up to 2. */
  width: number;
  height: number;
  /** Rotation in degrees around the centre. */
  rotation: number;
  /** Blur strength, 0..1. Zero disables the block. */
  strength: number;
  /** Edge softness as a fraction of the block's short side, 0..0.5. */
  feather: number;
  /** Corner radius as a fraction of the block's short side, 0..0.5. */
  radius?: number;
  /** Centre source while the block is active. */
  follow: BlurFollowMode;
  /** Fade-in/out duration in seconds (default 0; raise it for a soft entrance). */
  fade?: number;
}

export interface CaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface CaptionStyle {
  font: 'sans' | 'serif' | 'mono';
  /** Font size in project pixels (1080p reference). */
  size: number;
  position: 'top' | 'middle' | 'bottom';
  /** Emphasise the word currently being spoken. */
  highlightWord: boolean;
}

export interface Caption {
  id: string;
  start: number;
  end: number;
  text: string;
  words: CaptionWord[];
  style?: CaptionStyle;
}

/** Where the keystroke overlay sits inside the frame. */
export type KeystrokePosition =
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'
  | 'top-left'
  | 'top-right';

/**
 * Keystroke overlay presentation. Stored on the project so the same file renders
 * identically in preview, export and on another machine.
 */
export interface KeystrokeOverlayStyle {
  /** Off hides the lane content in preview/export without deleting the blocks. */
  enabled: boolean;
  position: KeystrokePosition;
  /** Font size at the 1080p reference width, project pixels. */
  size: number;
  /** Plate/text opacity, 0..1. */
  opacity: number;
}

export const DEFAULT_KEYSTROKE_STYLE: KeystrokeOverlayStyle = {
  enabled: true,
  position: 'bottom-left',
  size: 30,
  opacity: 0.92,
};

export interface Project {
  version: typeof PROJECT_VERSION;
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  canvas: { width: number; height: number; fps: number };
  background: Background;
  /** Display order, top to bottom: video tracks then audio tracks. */
  tracks: Track[];
  captions: Caption[];
  /** Auto-edit zoom blocks on the Effects lane. Additive and optional for older projects. */
  zooms?: ZoomSegment[];
  /** Animated blur / redaction blocks. Additive and optional for older projects. */
  blurs?: BlurBlock[];
  /** Editable keystroke overlay blocks (Keys lane). Additive and optional. */
  keystrokes?: KeystrokeChip[];
  /** Overlay presentation; defaults to the bottom-left Graphite & Bone chips. */
  keystrokeStyle?: KeystrokeOverlayStyle;
}

export const DEMO_PROJECT_ID = 'demo';

function baseTransform(x: number, y: number, width: number, height: number): Transform {
  return { x, y, width, height, scale: 1, rotation: 0, opacity: 1, radius: 18 };
}

function baseClip(
  id: string,
  name: string,
  kind: ClipKind,
  start: number,
  duration: number,
  transform: Transform,
  extras: Partial<Clip> = {},
): Clip {
  return {
    id,
    name,
    kind,
    start,
    duration,
    sourceIn: 0,
    transform,
    keyframes: {},
    volume: 1,
    fadeIn: 0.15,
    fadeOut: 0.15,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: kind === 'screen', motionBlur: 0 },
    ...extras,
  };
}

/** Fixture used by the shell until the recorder and media engine land. */
export function createDemoProject(): Project {
  return {
    version: PROJECT_VERSION,
    id: DEMO_PROJECT_ID,
    name: 'Demo — Ship faster',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas: { width: 1920, height: 1080, fps: 60 },
    background: {
      type: 'gradient',
      from: '#151513',
      to: '#10100f',
      angle: 135,
      blur: 0,
      padding: 0,
    },
    tracks: [
      {
        id: 'track-webcam',
        kind: 'video',
        name: 'Webcam',
        muted: false,
        locked: false,
        clips: [
          baseClip('clip-webcam', 'Webcam', 'webcam', 0, 27, baseTransform(1512, 672, 360, 360), {
            mask: { shape: 'circle', borderWidth: 3, borderColor: '#ffffff', feather: 2 },
            shadow: { opacity: 0.45 },
          }),
        ],
      },
      {
        id: 'track-screen',
        kind: 'video',
        name: 'Screen',
        muted: false,
        locked: false,
        clips: [
          baseClip('clip-screen', 'Screen recording', 'screen', 0, 27, {
            ...baseTransform(0, 0, 1920, 1080),
            radius: 0,
          }),
        ],
      },
      {
        id: 'track-mic',
        kind: 'audio',
        name: 'Microphone',
        muted: false,
        locked: false,
        clips: [baseClip('clip-mic', 'Narration', 'audio', 0, 27, baseTransform(0, 0, 0, 0))],
      },
      {
        id: 'track-system',
        kind: 'audio',
        name: 'System audio',
        muted: true,
        locked: false,
        clips: [],
      },
    ],
    captions: [],
    zooms: [],
  };
}

export function allClips(project: Project): Clip[] {
  return project.tracks.flatMap((track) => track.clips);
}

export function findClip(project: Project, clipId: string): Clip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return clip;
  }
  return undefined;
}

export function findTrackOfClip(project: Project, clipId: string): Track | undefined {
  return project.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
}

export function projectDuration(project: Project): number {
  let end = 0;
  for (const clip of allClips(project)) {
    end = Math.max(end, clip.start + clip.duration);
  }
  for (const block of project.keystrokes ?? []) {
    end = Math.max(end, block.end);
  }
  return Math.max(end, 1);
}

export function clipAtTime(track: Track, time: number): Clip | undefined {
  return track.clips.find((clip) => time >= clip.start && time < clip.start + clip.duration);
}

/** Immutable helper so stores and tests can share the same update discipline. */
export function editProject(project: Project, recipe: (draft: Project) => void): Project {
  return produce(project, recipe);
}
