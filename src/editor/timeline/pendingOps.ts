import { sortedClips, updateClip } from '@/state/ops';
import {
  type Caption,
  type CaptionWord,
  type Clip,
  findClip,
  type Project,
  type Track,
} from '@/state/schema';
import { clampFade } from './timelineMath';

/**
 * Ops that the timeline needs but `src/state/ops.ts` does not expose yet.
 *
 * They are deliberately pure `(project) => project` functions so `src/state`
 * can adopt them verbatim once WS-1 lands. The timeline commits the result
 * through the project store as a single undo entry.
 *
 * Track extras (`solo`, `hidden`, `volume`) are additive optional fields on
 * `Track`. The schema already documents that unknown fields survive a
 * round-trip; they should become first-class in `src/state/schema.ts` later.
 */

export interface TrackExtras {
  solo?: boolean;
  hidden?: boolean;
  /** Linear gain, 0..2 (1 = unity). */
  volume?: number;
}

export interface ResolvedTrackExtras {
  solo: boolean;
  hidden: boolean;
  volume: number;
}

export function readTrackExtras(track: Track): ResolvedTrackExtras {
  const extras = track as Track & TrackExtras;
  return {
    solo: extras.solo ?? false,
    hidden: extras.hidden ?? false,
    volume: extras.volume ?? 1,
  };
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(value, 0), 2);
}

export function setTrackExtras(project: Project, trackId: string, patch: TrackExtras): Project {
  let changed = false;
  const tracks = project.tracks.map((track) => {
    if (track.id !== trackId) return track;
    const current = readTrackExtras(track);
    const next: TrackExtras = {
      solo: patch.solo ?? current.solo,
      hidden: patch.hidden ?? current.hidden,
      volume: clampVolume(patch.volume ?? current.volume),
    };
    if (
      next.solo === current.solo &&
      next.hidden === current.hidden &&
      next.volume === current.volume
    ) {
      return track;
    }
    changed = true;
    return { ...track, ...next } as Track;
  });
  if (!changed) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

export interface FadePatch {
  fadeIn?: number;
  fadeOut?: number;
  videoFadeIn?: number;
  videoFadeOut?: number;
}

/**
 * Set fade lengths and clamp them so they never overlap inside a clip.
 * Values are seconds.
 */
export function setClipFades(project: Project, clipId: string, patch: FadePatch): Project {
  const clip = findClip(project, clipId);
  if (!clip) return project;

  const next: FadePatch = {};
  if (patch.fadeIn !== undefined || patch.fadeOut !== undefined) {
    const fadeIn = clampFade(
      patch.fadeIn ?? clip.fadeIn,
      clip.duration,
      patch.fadeOut ?? clip.fadeOut,
    );
    const fadeOut = clampFade(patch.fadeOut ?? clip.fadeOut, clip.duration, fadeIn);
    next.fadeIn = fadeIn;
    next.fadeOut = fadeOut;
  }
  if (patch.videoFadeIn !== undefined || patch.videoFadeOut !== undefined) {
    const videoFadeIn = clampFade(
      patch.videoFadeIn ?? clip.videoFadeIn,
      clip.duration,
      patch.videoFadeOut ?? clip.videoFadeOut,
    );
    const videoFadeOut = clampFade(
      patch.videoFadeOut ?? clip.videoFadeOut,
      clip.duration,
      videoFadeIn,
    );
    next.videoFadeIn = videoFadeIn;
    next.videoFadeOut = videoFadeOut;
  }
  if (Object.keys(next).length === 0) return project;
  return updateClip(project, clipId, next);
}

export interface ClipMove {
  clipId: string;
  /** Target track; omit to stay on the current track. */
  trackId?: string;
  /** New start time on the timeline, seconds. */
  start: number;
}

/**
 * Move several clips in one transaction, checking that each target track has
 * the same kind and is not locked.
 */
export function moveClips(project: Project, moves: ClipMove[]): Project {
  if (moves.length === 0) return project;
  const trackById = new Map(project.tracks.map((track) => [track.id, track]));
  const clipsByTrack = new Map<string, Clip[]>(
    project.tracks.map((track) => [track.id, [...track.clips]]),
  );
  let changed = false;

  for (const move of moves) {
    let sourceTrackId: string | undefined;
    let moving: Clip | undefined;
    for (const [trackId, clips] of clipsByTrack) {
      const found = clips.find((clip) => clip.id === move.clipId);
      if (found) {
        sourceTrackId = trackId;
        moving = found;
        break;
      }
    }
    if (!sourceTrackId || !moving) continue;

    const sourceTrack = trackById.get(sourceTrackId);
    const targetTrack = move.trackId ? trackById.get(move.trackId) : sourceTrack;
    if (!sourceTrack || !targetTrack) continue;
    if (sourceTrack.locked) continue;
    if (sourceTrack.kind !== targetTrack.kind || targetTrack.locked) continue;

    const nextStart = Math.max(0, move.start);
    if (sourceTrackId === targetTrack.id && Math.abs(nextStart - moving.start) < 1e-9) {
      continue;
    }

    clipsByTrack.set(
      sourceTrackId,
      (clipsByTrack.get(sourceTrackId) ?? []).filter((clip) => clip.id !== moving?.id),
    );
    clipsByTrack.set(targetTrack.id, [
      ...(clipsByTrack.get(targetTrack.id) ?? []),
      { ...moving, start: nextStart },
    ]);
    changed = true;
  }

  if (!changed) return project;
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: sortedClips(clipsByTrack.get(track.id) ?? []),
    })),
    updatedAt: new Date().toISOString(),
  };
}

export function removeClips(project: Project, clipIds: readonly string[]): Project {
  if (clipIds.length === 0) return project;
  const ids = new Set(clipIds);
  let changed = false;
  const tracks = project.tracks.map((track) => {
    const clips = track.clips.filter((clip) => !ids.has(clip.id));
    if (clips.length === track.clips.length) return track;
    changed = true;
    return { ...track, clips };
  });
  if (!changed) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

/** Split every selected clip that contains `time`, as one undo entry. */
export function splitClipsAtTime(
  project: Project,
  clipIds: readonly string[],
  time: number,
): Project {
  let next = project;
  for (const clipId of clipIds) {
    next = splitOneClip(next, clipId, time);
  }
  return next;
}

const MIN_SPLIT = 0.05;

/**
 * Local split implementation. `src/state/ops.ts`'s `splitClip` replaces the
 * whole track with the two halves, dropping any other clips on that track; this
 * version keeps them. Worth folding back into state once WS-1 owns the fix.
 */
function splitOneClip(project: Project, clipId: string, time: number): Project {
  let changed = false;
  const tracks = project.tracks.map((track) => {
    if (track.locked) return track;
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return track;
    const local = time - clip.start;
    if (local <= MIN_SPLIT || local >= clip.duration - MIN_SPLIT) return track;
    changed = true;
    const left: Clip = { ...clip, duration: local, fadeOut: 0, videoFadeOut: 0 };
    const right: Clip = {
      ...clip,
      id: crypto.randomUUID(),
      start: time,
      duration: clip.duration - local,
      sourceIn: clip.sourceIn + local,
      fadeIn: 0,
      videoFadeIn: 0,
    };
    const others = track.clips.filter((candidate) => candidate.id !== clipId);
    return { ...track, clips: sortedClips([...others, left, right]) };
  });
  if (!changed) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

const RIPPLE_EPSILON = 1e-6;

/**
 * Delete clips and close the gaps they leave, independently per track.
 * A clip that starts after a removed range slides left by that range's length.
 */
export function rippleDelete(project: Project, clipIds: readonly string[]): Project {
  if (clipIds.length === 0) return project;
  const ids = new Set(clipIds);
  let changed = false;

  const tracks = project.tracks.map((track) => {
    const removed = track.clips.filter((clip) => ids.has(clip.id));
    if (removed.length === 0) return track;
    changed = true;
    const ranges = removed
      .map((clip) => ({ start: clip.start, end: clip.start + clip.duration }))
      .sort((a, b) => a.start - b.start);
    const kept = track.clips
      .filter((clip) => !ids.has(clip.id))
      .map((clip) => {
        let shift = 0;
        for (const range of ranges) {
          if (clip.start >= range.end - RIPPLE_EPSILON) shift += range.end - range.start;
        }
        return shift > 0 ? { ...clip, start: Math.max(0, clip.start - shift) } : clip;
      });
    return { ...track, clips: sortedClips(kept) };
  });

  if (!changed) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

/** Clips that can be split at `time` (used to decide if the S key is a no-op). */
export function splittableClipsAtTime(
  project: Project,
  clipIds: readonly string[],
  time: number,
): string[] {
  const ids = new Set(clipIds);
  const result: string[] = [];
  for (const track of project.tracks) {
    if (track.locked) continue;
    for (const clip of track.clips) {
      if (!ids.has(clip.id)) continue;
      const local = time - clip.start;
      if (local > 0.05 && local < clip.duration - 0.05) result.push(clip.id);
    }
  }
  return result;
}

/* -------------------------------------------------------------------------- */
/* Zooms (Effects lane)                                                       */
/* -------------------------------------------------------------------------- */

/**
 * WS-7 is adding this shape to `src/state/schema.ts` as optional
 * `project.zooms`. Until it lands, the timeline reads/writes it through the
 * extra-field cast below; unknown fields already survive persistence.
 */
export interface ZoomFocus {
  mode: 'auto' | 'fixed';
  /** Normalised 0..1 focus point in the captured frame. */
  x: number;
  y: number;
}

export interface ZoomSpotlight {
  enabled: boolean;
  /** 0..1 dim outside the spotlight. */
  dim: number;
  /** Normalised radius. */
  radius: number;
  /** 0..1 feather. */
  feather: number;
}

export interface ZoomSegment {
  id: string;
  /** Timeline seconds, inclusive. */
  start: number;
  /** Timeline seconds, exclusive. */
  end: number;
  /** 1 = no zoom. */
  scale: number;
  focus: ZoomFocus;
  spotlight?: ZoomSpotlight;
}

export interface ZoomPatch {
  start?: number;
  end?: number;
  scale?: number;
  focus?: Partial<ZoomFocus>;
  spotlight?: Partial<ZoomSpotlight>;
}

export type ProjectWithZooms = Project & { zooms?: ZoomSegment[] };

const MIN_ZOOM_DURATION = 0.2;

export const DEFAULT_ZOOM_SPOTLIGHT: ZoomSpotlight = {
  enabled: false,
  dim: 0.35,
  radius: 0.28,
  feather: 0.35,
};

export function readZooms(project: Project): ZoomSegment[] {
  const value = (project as ProjectWithZooms).zooms;
  return Array.isArray(value) ? value : [];
}

function withZooms(project: Project, zooms: ZoomSegment[]): Project {
  const sorted = [...zooms].sort((a, b) => a.start - b.start);
  return { ...project, zooms: sorted, updatedAt: new Date().toISOString() } as Project;
}

export function createZoomSegment(id: string, start: number, duration = 2.5): ZoomSegment {
  const safeStart = Math.max(0, start);
  return {
    id,
    start: safeStart,
    end: safeStart + Math.max(MIN_ZOOM_DURATION, duration),
    scale: 1.5,
    focus: { mode: 'auto', x: 0.5, y: 0.5 },
    spotlight: { ...DEFAULT_ZOOM_SPOTLIGHT },
  };
}

export function addZoom(project: Project, zoom: ZoomSegment): Project {
  return withZooms(project, [...readZooms(project), zoom]);
}

export function removeZoom(project: Project, zoomId: string): Project {
  const zooms = readZooms(project);
  const next = zooms.filter((zoom) => zoom.id !== zoomId);
  return next.length === zooms.length ? project : withZooms(project, next);
}

export function moveZoom(project: Project, zoomId: string, start: number): Project {
  const zooms = readZooms(project);
  let changed = false;
  const next = zooms.map((zoom) => {
    if (zoom.id !== zoomId) return zoom;
    const nextStart = Math.max(0, start);
    if (Math.abs(nextStart - zoom.start) < 1e-9) return zoom;
    changed = true;
    return { ...zoom, start: nextStart, end: nextStart + (zoom.end - zoom.start) };
  });
  return changed ? withZooms(project, next) : project;
}

export function trimZoom(
  project: Project,
  zoomId: string,
  edge: 'start' | 'end',
  time: number,
): Project {
  const zooms = readZooms(project);
  let changed = false;
  const next = zooms.map((zoom) => {
    if (zoom.id !== zoomId) return zoom;
    if (edge === 'start') {
      const start = Math.max(0, Math.min(time, zoom.end - MIN_ZOOM_DURATION));
      if (Math.abs(start - zoom.start) < 1e-9) return zoom;
      changed = true;
      return { ...zoom, start };
    }
    const end = Math.max(zoom.start + MIN_ZOOM_DURATION, time);
    if (Math.abs(end - zoom.end) < 1e-9) return zoom;
    changed = true;
    return { ...zoom, end };
  });
  return changed ? withZooms(project, next) : project;
}

export function updateZoom(project: Project, zoomId: string, patch: ZoomPatch): Project {
  const zooms = readZooms(project);
  let changed = false;
  const next = zooms.map((zoom) => {
    if (zoom.id !== zoomId) return zoom;
    const start = patch.start === undefined ? zoom.start : Math.max(0, patch.start);
    const end = patch.end === undefined ? zoom.end : Math.max(start + MIN_ZOOM_DURATION, patch.end);
    const scale = patch.scale === undefined ? zoom.scale : Math.max(1, patch.scale);
    const focus = patch.focus
      ? {
          mode: patch.focus.mode ?? zoom.focus.mode,
          x: patch.focus.x ?? zoom.focus.x,
          y: patch.focus.y ?? zoom.focus.y,
        }
      : zoom.focus;
    const spotlight = patch.spotlight
      ? { ...(zoom.spotlight ?? DEFAULT_ZOOM_SPOTLIGHT), ...patch.spotlight }
      : zoom.spotlight;
    changed = true;
    return { ...zoom, start, end, scale, focus, spotlight };
  });
  return changed ? withZooms(project, next) : project;
}

/* -------------------------------------------------------------------------- */
/* Captions (Captions lane)                                                   */
/* -------------------------------------------------------------------------- */

const MIN_CAPTION_DURATION = 0.1;

function wordsToText(words: CaptionWord[]): string {
  return words.map((word) => word.text).join(' ');
}

function sortCaptions(captions: Caption[]): Caption[] {
  return [...captions].sort((a, b) => a.start - b.start);
}

export function createCaption(
  id: string,
  start: number,
  duration = 2,
  text = 'New caption',
): Caption {
  const safeStart = Math.max(0, start);
  return {
    id,
    start: safeStart,
    end: safeStart + Math.max(MIN_CAPTION_DURATION, duration),
    text,
    words: [],
  };
}

export function addCaption(project: Project, caption: Caption): Project {
  return {
    ...project,
    captions: sortCaptions([...project.captions, caption]),
    updatedAt: new Date().toISOString(),
  };
}

export function removeCaption(project: Project, captionId: string): Project {
  const next = project.captions.filter((caption) => caption.id !== captionId);
  if (next.length === project.captions.length) return project;
  return { ...project, captions: next, updatedAt: new Date().toISOString() };
}

export function updateCaptionText(project: Project, captionId: string, text: string): Project {
  const clean = text.replace(/\s+/g, ' ').trim();
  let changed = false;
  const captions = project.captions.map((caption) => {
    if (caption.id !== captionId) return caption;
    const tokens = clean.length > 0 ? clean.split(' ') : [];
    const sameWords =
      caption.words.length === 0 ||
      (caption.words.length === tokens.length &&
        caption.words.every((word, index) => word.text === tokens[index]));
    if (caption.text === clean && sameWords) return caption;
    const words = sameWords
      ? caption.words
      : caption.words.length === tokens.length
        ? caption.words.map((word, index) => ({ ...word, text: tokens[index] ?? word.text }))
        : [];
    changed = true;
    return { ...caption, text: clean, words };
  });
  return changed ? { ...project, captions, updatedAt: new Date().toISOString() } : project;
}

export function moveCaption(project: Project, captionId: string, start: number): Project {
  let changed = false;
  const captions = project.captions.map((caption) => {
    if (caption.id !== captionId) return caption;
    const nextStart = Math.max(0, start);
    const delta = nextStart - caption.start;
    if (Math.abs(delta) < 1e-9) return caption;
    changed = true;
    return {
      ...caption,
      start: nextStart,
      end: caption.end + delta,
      words: caption.words.map((word) => ({
        ...word,
        start: word.start + delta,
        end: word.end + delta,
      })),
    };
  });
  return changed ? { ...project, captions, updatedAt: new Date().toISOString() } : project;
}

export function trimCaption(
  project: Project,
  captionId: string,
  edge: 'start' | 'end',
  time: number,
): Project {
  let changed = false;
  const captions = project.captions.map((caption) => {
    if (caption.id !== captionId) return caption;
    const start =
      edge === 'start'
        ? Math.max(0, Math.min(time, caption.end - MIN_CAPTION_DURATION))
        : caption.start;
    const end = edge === 'end' ? Math.max(caption.start + MIN_CAPTION_DURATION, time) : caption.end;
    if (Math.abs(start - caption.start) < 1e-9 && Math.abs(end - caption.end) < 1e-9) {
      return caption;
    }
    changed = true;
    const kept = caption.words.filter((word) => word.end > start + 1e-6 && word.start < end - 1e-6);
    return {
      ...caption,
      start,
      end,
      words: kept,
      text: caption.words.length > 0 && kept.length > 0 ? wordsToText(kept) : caption.text,
    };
  });
  return changed ? { ...project, captions, updatedAt: new Date().toISOString() } : project;
}

export function splitCaption(project: Project, captionId: string, time: number): Project {
  const caption = project.captions.find((candidate) => candidate.id === captionId);
  if (!caption) return project;
  if (time <= caption.start + MIN_CAPTION_DURATION || time >= caption.end - MIN_CAPTION_DURATION) {
    return project;
  }

  let leftWords: CaptionWord[] = [];
  let rightWords: CaptionWord[] = [];
  let leftText = '';
  let rightText = '';

  if (caption.words.length > 0) {
    leftWords = caption.words.filter((word) => word.start < time);
    rightWords = caption.words.filter((word) => word.start >= time);
    if (leftWords.length > 0 && rightWords.length > 0) {
      leftText = wordsToText(leftWords);
      rightText = wordsToText(rightWords);
    }
  }

  if (!leftText || !rightText) {
    const ratio = (time - caption.start) / (caption.end - caption.start);
    const tokens = caption.text.trim().split(/\s+/);
    if (tokens.length >= 2) {
      const tokenIndex = Math.min(
        Math.max(1, Math.round(tokens.length * ratio)),
        tokens.length - 1,
      );
      leftText = tokens.slice(0, tokenIndex).join(' ');
      rightText = tokens.slice(tokenIndex).join(' ');
    } else {
      const index = Math.min(
        Math.max(1, Math.round(caption.text.length * ratio)),
        Math.max(1, caption.text.length - 1),
      );
      leftText = caption.text.slice(0, index).trim();
      rightText = caption.text.slice(index).trim();
    }
    leftWords = [];
    rightWords = [];
    if (!leftText || !rightText) return project;
  }

  const left: Caption = { ...caption, end: time, text: leftText, words: leftWords };
  const right: Caption = {
    ...caption,
    id: crypto.randomUUID(),
    start: time,
    text: rightText,
    words: rightWords,
  };
  const captions = sortCaptions([
    ...project.captions.filter((candidate) => candidate.id !== captionId),
    left,
    right,
  ]);
  return { ...project, captions, updatedAt: new Date().toISOString() };
}

/** Merge a caption with an explicit neighbour or the next/previous caption. */
export function mergeCaption(project: Project, captionId: string, neighborId?: string): Project {
  const sorted = sortCaptions(project.captions);
  const index = sorted.findIndex((caption) => caption.id === captionId);
  if (index === -1) return project;
  const selected = sorted[index];
  const neighbor = neighborId
    ? sorted.find((caption) => caption.id === neighborId)
    : (sorted[index + 1] ?? sorted[index - 1]);
  if (!selected || !neighbor || neighbor.id === selected.id) return project;

  const earlier = selected.start <= neighbor.start ? selected : neighbor;
  const later = earlier === selected ? neighbor : selected;
  const words = [...earlier.words, ...later.words].sort((a, b) => a.start - b.start);
  const merged: Caption = {
    ...earlier,
    start: Math.min(selected.start, neighbor.start),
    end: Math.max(selected.end, neighbor.end),
    text: `${earlier.text} ${later.text}`.trim(),
    words,
  };
  const captions = sortCaptions([
    ...project.captions.filter((caption) => caption.id !== earlier.id && caption.id !== later.id),
    merged,
  ]);
  return { ...project, captions, updatedAt: new Date().toISOString() };
}
