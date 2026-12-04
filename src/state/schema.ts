import { produce } from 'immer';
import type { ZoomSegment } from '@/engine/autoedit/types';

export const PROJECT_VERSION = 1;

export type TrackKind = 'video' | 'audio';
export type ClipKind = 'screen' | 'webcam' | 'video' | 'image' | 'audio';
export type Easing = 'linear' | 'easeInOut';
export type DeviceFrame = 'none' | 'browser' | 'laptop' | 'phone';
export type WebcamShape = 'circle' | 'rounded' | 'rectangle' | 'full';
export type ZoomFocusMode = 'cursor' | 'point';
export type ZoomEase = 'smooth' | 'snappy' | 'linear';

export interface ZoomSpotlight {
  enabled: boolean;
  /** 0..1 darkening outside the spotlight. */
  dim: number;
  /** Normalized radius of the lit area. */
  radius: number;
  /** 0..1 edge feather. */
  feather: number;
}

export interface ZoomSegment {
  id: string;
  /** Timeline seconds. */
  start: number;
  end: number;
  /** 1 = 100%. */
  scale: number;
  focus: {
    mode: ZoomFocusMode;
    /** Normalized focus point in the project frame (0..1). */
    x: number;
    y: number;
  };
  ease: ZoomEase;
  spotlight: ZoomSpotlight;
}

export interface Keyframe<T = number> {
  /** Seconds on the timeline. */
  time: number;
  value: T;
  easing?: Easing;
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
  /** 0..1 drop-shadow strength around the layer. Optional; renderer defaults to 0. */
  shadow?: number;
}

export interface ClipEffects {
  /** Bake a custom cursor overlay for screen recordings. */
  cursor: boolean;
  /** 0..1, adds directional blur while the layer moves. */
  motionBlur: number;
  /** Remove the webcam background with the on-device matte. Optional; defaults to off. */
  matte?: boolean;
  /** 0..1 matte edge softness. Optional; defaults to 0.35. */
  matteSoftness?: number;
  /** Webcam framing preset. Optional; renderer defaults to 'rounded'. */
  webcamShape?: WebcamShape;
  /** Webcam border width in project pixels. Optional; defaults to 0. */
  webcamBorder?: number;
  /** 0..1 webcam drop-shadow strength. Optional; defaults to 0. */
  webcamShadow?: number;
  /** Optional device chrome drawn around screen recordings. Defaults to 'none'. */
  deviceFrame?: DeviceFrame;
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
  /** Editable zoom blocks; the timeline Effects lane renders these. */
  zoomSegments?: ZoomSegment[];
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
  blur: number;
  /** Canvas padding around the composed scene, in project pixels. Optional; defaults to 0. */
  padding?: number;
  /** 0..1 drop-shadow strength for the padded scene. Optional; defaults to 0. */
  shadow?: number;
  /** Animate gradient presets. Optional; defaults to false. */
  animated?: boolean;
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
      from: '#0e2a24',
      to: '#070b12',
      angle: 135,
      blur: 0,
    },
    tracks: [
      {
        id: 'track-webcam',
        kind: 'video',
        name: 'Webcam',
        muted: false,
        locked: false,
        clips: [
          baseClip('clip-webcam', 'Webcam', 'webcam', 0, 27, baseTransform(1296, 648, 480, 360)),
        ],
      },
      {
        id: 'track-screen',
        kind: 'video',
        name: 'Screen',
        muted: false,
        locked: false,
        clips: [
          baseClip(
            'clip-screen',
            'Screen recording',
            'screen',
            0,
            27,
            baseTransform(160, 90, 1600, 900),
          ),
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
  return Math.max(end, 1);
}

export function clipAtTime(track: Track, time: number): Clip | undefined {
  return track.clips.find((clip) => time >= clip.start && time < clip.start + clip.duration);
}

/** Immutable helper so stores and tests can share the same update discipline. */
export function editProject(project: Project, recipe: (draft: Project) => void): Project {
  return produce(project, recipe);
}
