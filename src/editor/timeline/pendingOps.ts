import {
  moveClip as moveClipOne,
  removeClip as removeClipOne,
  rippleDelete as rippleDeleteOne,
  splitClip,
} from '@/state/ops';
import {
  type Caption,
  type CaptionWord,
  findTrackOfClip,
  type Project,
  type Track,
  type ZoomSegment,
  type ZoomSpotlight,
} from '@/state/schema';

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

export type { ZoomSegment, ZoomSpotlight } from '@/state/schema';
/** The focus block lives inside `ZoomSegment`; alias it for the lane API. */
export type ZoomFocus = ZoomSegment['focus'];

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

export interface ClipMove {
  clipId: string;
  /** Target track; omit to stay on the current track. */
  trackId?: string;
  /** New start time on the timeline, seconds. */
  start: number;
}

/**
 * Move several clips in one transaction. Delegates to the canonical single
 * clip op so crossfades, locking and kind checks stay consistent.
 */
export function moveClips(project: Project, moves: ClipMove[]): Project {
  let next = project;
  for (const move of moves) {
    const targetTrackId = move.trackId ?? findTrackOfClip(next, move.clipId)?.id;
    if (!targetTrackId) continue;
    next = moveClipOne(next, move.clipId, targetTrackId, move.start);
  }
  return next;
}

export function removeClips(project: Project, clipIds: readonly string[]): Project {
  let next = project;
  for (const clipId of clipIds) {
    next = removeClipOne(next, clipId);
  }
  return next;
}

/** Remove a track and every clip on it. Locked tracks are protected. */
export function removeTrack(project: Project, trackId: string): Project {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.locked) return project;
  const tracks = project.tracks.filter((candidate) => candidate.id !== trackId);
  if (tracks.length === project.tracks.length) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

/**
 * Move a track one slot up or down inside its own kind group. Video tracks stay
 * above audio tracks; the schema's display-order invariant never breaks.
 */
export function moveTrack(project: Project, trackId: string, delta: -1 | 1): Project {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track) return project;
  const group = project.tracks.filter((candidate) => candidate.kind === track.kind);
  const position = group.findIndex((candidate) => candidate.id === trackId);
  const neighbor = group[position + delta];
  if (!neighbor) return project;

  const sourceIndex = project.tracks.findIndex((candidate) => candidate.id === trackId);
  const targetIndex = project.tracks.findIndex((candidate) => candidate.id === neighbor.id);
  if (sourceIndex === -1 || targetIndex === -1) return project;
  const tracks = [...project.tracks];
  tracks[sourceIndex] = neighbor;
  tracks[targetIndex] = track;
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
    next = splitClip(next, clipId, time);
  }
  return next;
}

/**
 * Ripple-delete several clips with the canonical single-clip ripple logic so
 * crossfades are reconciled exactly as the renderer expects.
 */
export function rippleDelete(project: Project, clipIds: readonly string[]): Project {
  let next = project;
  for (const clipId of clipIds) {
    next = rippleDeleteOne(next, clipId);
  }
  return next;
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

export interface ZoomPatch {
  start?: number;
  end?: number;
  scale?: number;
  focus?: Partial<ZoomFocus>;
  spotlight?: Partial<ZoomSpotlight>;
  ease?: ZoomSegment['ease'];
}

const MIN_ZOOM_DURATION = 0.2;

export const DEFAULT_ZOOM_SPOTLIGHT: ZoomSpotlight = {
  enabled: false,
  dim: 0.35,
  radius: 0.28,
  feather: 0.35,
};

export function readZooms(project: Project): ZoomSegment[] {
  return project.zooms ?? [];
}

function withZooms(project: Project, zooms: ZoomSegment[]): Project {
  const sorted = [...zooms].sort((a, b) => a.start - b.start);
  return { ...project, zooms: sorted, updatedAt: new Date().toISOString() };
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
    ease: 'spring',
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
    const ease = patch.ease ?? zoom.ease;
    changed = true;
    return { ...zoom, start, end, scale, focus, spotlight, ease };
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
