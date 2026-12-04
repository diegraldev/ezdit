import { addClip, addTrack, MIN_CLIP_DURATION, trackKindForClip } from '@/state/ops';
import type { Clip, ClipKind, Project, Track, TrackKind, Transform } from '@/state/schema';
import type { MediaKind } from './types';

/**
 * Turn media-bin assets into timed clips on the right tracks.
 *
 * Pure and framework-free: the shell computes the next project here and commits it once, so an
 * import (or a whole recording take) is a single undo entry.
 */

export const IMAGE_CLIP_DURATION = 5;
export const AUDIO_CLIP_DURATION = 10;
export const VIDEO_CLIP_DURATION = 10;
/** Keeps the default full-frame layer inside the canvas, matching the demo composition. */
const PADDING_FRACTION = 1 / 12;
const WEBCAM_WIDTH_FRACTION = 0.2;
const WEBCAM_MARGIN_FRACTION = 0.025;
const EPSILON = 1e-4;

export interface PlacementAsset {
  id: string;
  name: string;
  kind: MediaKind;
  /** Recording sources override the bin kind (`screen`, `webcam`). */
  clipKind?: ClipKind;
  duration?: number;
  width?: number;
  height?: number;
}

export interface PlacementOptions {
  /** Seconds on the timeline; negative values clamp to 0. */
  at: number;
  /** The document canvas, used for default transforms. */
  canvas: Project['canvas'];
  /** Insert on this track when it is unlocked and has room. */
  trackId?: string;
}

export interface PlacedClip {
  clipId: string;
  trackId: string;
}

export interface PlacementResult extends PlacedClip {
  project: Project;
}

export function clipKindForAsset(asset: PlacementAsset): ClipKind {
  if (asset.clipKind) return asset.clipKind;
  if (asset.kind === 'image') return 'image';
  if (asset.kind === 'audio') return 'audio';
  return 'video';
}

export function durationForAsset(asset: PlacementAsset): number {
  const known = asset.duration;
  if (known !== undefined && Number.isFinite(known) && known > 0) return known;
  if (asset.kind === 'image') return IMAGE_CLIP_DURATION;
  if (asset.kind === 'audio') return AUDIO_CLIP_DURATION;
  return VIDEO_CLIP_DURATION;
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Sensible first layout: screen/video/image fills the padded canvas with the source aspect,
 * the webcam is a small bubble in the bottom-right, audio has no visual transform.
 */
export function defaultTransform(
  clipKind: ClipKind,
  canvas: Project['canvas'],
  source?: { width?: number; height?: number },
): Transform {
  if (clipKind === 'audio') {
    return { x: 0, y: 0, width: 0, height: 0, scale: 1, rotation: 0, opacity: 1, radius: 0 };
  }

  const canvasWidth = Math.max(1, canvas.width);
  const canvasHeight = Math.max(1, canvas.height);
  const aspect =
    source?.width && source?.height && source.height > 0 ? source.width / source.height : 16 / 9;

  if (clipKind === 'webcam') {
    const width = Math.round(canvasWidth * WEBCAM_WIDTH_FRACTION);
    const height = Math.max(1, Math.round(width / aspect));
    const margin = Math.round(canvasWidth * WEBCAM_MARGIN_FRACTION);
    return {
      x: Math.max(0, canvasWidth - width - margin),
      y: Math.max(0, canvasHeight - height - margin),
      width,
      height,
      scale: 1,
      rotation: 0,
      opacity: 1,
      radius: 18,
    };
  }

  const padX = canvasWidth * PADDING_FRACTION;
  const padY = canvasHeight * PADDING_FRACTION;
  const boxWidth = canvasWidth - padX * 2;
  const boxHeight = canvasHeight - padY * 2;
  let width = boxWidth;
  let height = boxWidth / aspect;
  if (height > boxHeight) {
    height = boxHeight;
    width = boxHeight * aspect;
  }
  return {
    x: round((canvasWidth - width) / 2),
    y: round((canvasHeight - height) / 2),
    width: round(width),
    height: round(height),
    scale: 1,
    rotation: 0,
    opacity: 1,
    radius: 18,
  };
}

export function createClipForAsset(
  asset: PlacementAsset,
  options: PlacementOptions,
  start: number,
): Clip {
  const kind = clipKindForAsset(asset);
  const duration = Math.max(MIN_CLIP_DURATION, durationForAsset(asset));
  const isAudio = kind === 'audio';
  return {
    id: crypto.randomUUID(),
    name: asset.name || 'Untitled',
    kind,
    start: Math.max(0, round(start)),
    duration: round(duration),
    sourceIn: 0,
    mediaId: asset.id,
    transform: defaultTransform(kind, options.canvas, {
      width: asset.width,
      height: asset.height,
    }),
    keyframes: {},
    volume: 1,
    fadeIn: isAudio ? Math.min(0.15, duration / 2) : 0,
    fadeOut: isAudio ? Math.min(0.15, duration / 2) : 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: kind === 'screen', motionBlur: 0 },
  };
}

/** Id of the clip that already references this media file, if it is still on the timeline. */
export function findClipIdForMedia(project: Project, mediaId: string): string | null {
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (clip.mediaId === mediaId) return clip.id;
    }
  }
  return null;
}

export function trackHasRoom(track: Track, start: number, duration: number): boolean {
  const end = start + duration;
  return !track.clips.some(
    (clip) => start < clip.start + clip.duration - EPSILON && clip.start < end - EPSILON,
  );
}

function hasClipKind(track: Track, kind: ClipKind): boolean {
  return track.clips.some((clip) => clip.kind === kind);
}

/**
 * Pick an unlocked track of the right kind with room at `start`. Tracks that already hold the
 * same clip kind win (screen recordings stay on the screen track), then the top-most one.
 */
export function findPlacementTrack(
  project: Project,
  kind: TrackKind,
  clipKind: ClipKind,
  start: number,
  duration: number,
  preferredTrackId?: string,
): Track | null {
  const candidates = project.tracks.filter(
    (track) => track.kind === kind && !track.locked && trackHasRoom(track, start, duration),
  );
  if (preferredTrackId) {
    const preferred = candidates.find((track) => track.id === preferredTrackId);
    if (preferred) return preferred;
  }
  const matching = candidates.find((track) => hasClipKind(track, clipKind));
  return matching ?? candidates[0] ?? null;
}

/** Insert one asset at `at`, creating a track when every existing one is busy. */
export function insertMediaAsset(
  project: Project,
  asset: PlacementAsset,
  options: PlacementOptions,
): PlacementResult | null {
  const clipKind = clipKindForAsset(asset);
  const trackKind = trackKindForClip(clipKind);
  const duration = Math.max(MIN_CLIP_DURATION, durationForAsset(asset));
  const start = Math.max(0, Number.isFinite(options.at) ? options.at : 0);
  const clip = createClipForAsset(asset, options, start);

  let working = project;
  let track = findPlacementTrack(working, trackKind, clipKind, start, duration, options.trackId);

  if (!track) {
    const before = new Set(working.tracks.map((candidate) => candidate.id));
    working = addTrack(working, trackKind);
    track = working.tracks.find((candidate) => !before.has(candidate.id)) ?? null;
  }
  if (!track) return null;

  const withClip = addClip(working, track.id, clip);
  if (withClip === working) return null;
  // addTrack gave the new track a generated id; the clip must match the final one.
  const placedTrack = withClip.tracks.find((candidate) =>
    candidate.clips.some((item) => item.id === clip.id),
  );
  if (!placedTrack) return null;
  return { project: withClip, clipId: clip.id, trackId: placedTrack.id };
}

/**
 * Insert several assets starting at the same time. Screen and webcam (or mic and system audio)
 * land on separate tracks because a track cannot hold two clips that overlap.
 */
export function insertMediaAssets(
  project: Project,
  assets: readonly PlacementAsset[],
  options: PlacementOptions,
): { project: Project; clips: PlacedClip[] } {
  let working = project;
  const clips: PlacedClip[] = [];
  for (const asset of assets) {
    const placed = insertMediaAsset(working, asset, options);
    if (!placed) continue;
    working = placed.project;
    clips.push({ clipId: placed.clipId, trackId: placed.trackId });
  }
  return { project: working, clips };
}
