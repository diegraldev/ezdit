import {
  type BlurBlock,
  type Caption,
  type Clip,
  DEFAULT_KEYSTROKE_STYLE,
  type Keyframe,
  type KeystrokeChip,
  type KeystrokeOverlayStyle,
  type Project,
  type Track,
  type TrackKind,
  type Transform,
  type ZoomSegment,
} from './schema';

/** Shortest clip we allow after a split or trim, in seconds. */
export const MIN_CLIP_DURATION = 0.05;
/** Floating-point tolerance for clip edges, in seconds. */
const EPSILON = 1e-4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

export function sortedClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start);
}

/** Video tracks only hold visual clips; audio tracks only hold audio clips. */
export function trackKindForClip(kind: Clip['kind']): TrackKind {
  return kind === 'audio' ? 'audio' : 'video';
}

function touch(project: Project, tracks: Track[]): Project {
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

/**
 * Drops crossfades whose overlap no longer matches the clip before them. Structural edits
 * (move/trim/split/delete) can leave a stale transition; clearing it is safer than rendering
 * a fade against the wrong neighbour.
 */
function reconcileCrossfades(clips: Clip[]): Clip[] {
  let changed = false;
  const next = clips.map((clip, index) => {
    if (!clip.crossfade) return clip;
    const previous = index > 0 ? clips[index - 1] : undefined;
    const gap = previous ? clip.start - (previous.start + previous.duration) : Number.NaN;
    if (!previous || Math.abs(gap + clip.crossfade) > EPSILON) {
      changed = true;
      return { ...clip, crossfade: undefined };
    }
    return clip;
  });
  return changed ? next : clips;
}

function withTrack(project: Project, trackId: string, update: (track: Track) => Track): Project {
  let changed = false;
  const tracks = project.tracks.map((track) => {
    if (track.id !== trackId) return track;
    const next = update(track);
    if (next === track) return track;
    changed = true;
    return next;
  });
  return changed ? touch(project, tracks) : project;
}

function mapClip(project: Project, clipId: string, update: (clip: Clip) => Clip): Project {
  for (const track of project.tracks) {
    const index = track.clips.findIndex((clip) => clip.id === clipId);
    if (index === -1) continue;
    const clip = track.clips[index];
    if (!clip) return project;
    const nextClip = update(clip);
    if (nextClip === clip) return project;
    const clips = sortedClips(
      reconcileCrossfades(track.clips.map((candidate, i) => (i === index ? nextClip : candidate))),
    );
    return withTrack(project, track.id, () => ({ ...track, clips }));
  }
  return project;
}

/**
 * Add a track. `position` is a 0-based index inside the kind's own group: 0 is the topmost
 * video track, while audio defaults to the bottom. Video always stays above audio.
 */
export function addTrack(project: Project, kind: TrackKind, position?: number): Project {
  const sameKind = project.tracks.filter((track) => track.kind === kind);
  const groupStart = project.tracks.findIndex((track) => track.kind === kind);
  const insertBase =
    groupStart === -1 ? (kind === 'video' ? 0 : project.tracks.length) : groupStart;
  const maxPosition = sameKind.length;
  const requested = position ?? (kind === 'video' ? 0 : maxPosition);
  const offset = clamp(Math.trunc(finite(requested)), 0, maxPosition);

  const track: Track = {
    id: crypto.randomUUID(),
    kind,
    name: kind === 'video' ? `Video ${maxPosition + 1}` : `Audio ${maxPosition + 1}`,
    muted: false,
    locked: false,
    clips: [],
  };
  const tracks = [...project.tracks];
  tracks.splice(insertBase + offset, 0, track);
  // Video tracks grow upward, audio tracks downward.
  return touch(project, tracks);
}

/**
 * Insert a fully built clip on a track. The track must exist, be unlocked and match the clip
 * kind (visual clips go on video tracks, audio clips on audio tracks). Clips stay sorted by
 * start, and an already-used clip id is rejected so ids remain unique.
 */
export function addClip(project: Project, trackId: string, clip: Clip): Project {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.locked) return project;
  if (track.kind !== trackKindForClip(clip.kind)) return project;
  if (!Number.isFinite(clip.start) || !Number.isFinite(clip.duration)) return project;
  if (clip.start < 0 || clip.duration < MIN_CLIP_DURATION) return project;
  if (project.tracks.some((candidate) => candidate.clips.some((item) => item.id === clip.id))) {
    return project;
  }
  return withTrack(project, track.id, () => ({
    ...track,
    clips: sortedClips([...track.clips, clip]),
  }));
}

export function moveClip(
  project: Project,
  clipId: string,
  targetTrackId: string,
  start: number,
): Project {
  const source = project.tracks.find((track) => track.clips.some((clip) => clip.id === clipId));
  const target = project.tracks.find((track) => track.id === targetTrackId);
  const clip = source?.clips.find((candidate) => candidate.id === clipId);
  if (!source || !target || !clip || source.kind !== target.kind) return project;
  if (source.locked || target.locked) return project;

  const nextStart = Math.max(0, finite(start, clip.start));
  if (Math.abs(nextStart - clip.start) < EPSILON && source.id === target.id) return project;

  const moved: Clip = { ...clip, start: nextStart, crossfade: undefined };
  const tracks = project.tracks.map((track) => {
    if (track.id === source.id && track.id === target.id) {
      const clips = sortedClips(
        reconcileCrossfades(
          track.clips.map((candidate) => (candidate.id === clipId ? moved : candidate)),
        ),
      );
      return { ...track, clips };
    }
    if (track.id === source.id) {
      return {
        ...track,
        clips: reconcileCrossfades(track.clips.filter((candidate) => candidate.id !== clipId)),
      };
    }
    if (track.id === target.id) {
      const clips = sortedClips(reconcileCrossfades([...track.clips, moved]));
      return { ...track, clips };
    }
    return track;
  });
  return touch(project, tracks);
}

export function updateClip(project: Project, clipId: string, patch: Partial<Clip>): Project {
  if (Object.keys(patch).length === 0) return project;
  return mapClip(project, clipId, (clip) => ({
    ...clip,
    ...patch,
    transform: patch.transform ? { ...clip.transform, ...patch.transform } : clip.transform,
    effects: patch.effects ? { ...clip.effects, ...patch.effects } : clip.effects,
  }));
}

export function updateTrack(
  project: Project,
  trackId: string,
  patch: Partial<Pick<Track, 'name' | 'muted' | 'locked'>>,
): Project {
  if (Object.keys(patch).length === 0) return project;
  return withTrack(project, trackId, (track) => ({ ...track, ...patch }));
}

export function removeClip(project: Project, clipId: string): Project {
  const track = project.tracks.find((candidate) =>
    candidate.clips.some((clip) => clip.id === clipId),
  );
  if (!track) return project;
  return withTrack(project, track.id, (current) => ({
    ...current,
    clips: reconcileCrossfades(current.clips.filter((clip) => clip.id !== clipId)),
  }));
}

/** Keep fades inside a clip's visible duration after structural edits. */
function clampFades(clip: Clip): Clip {
  return {
    ...clip,
    fadeIn: clamp(clip.fadeIn, 0, clip.duration),
    fadeOut: clamp(clip.fadeOut, 0, clip.duration),
    videoFadeIn: clamp(clip.videoFadeIn, 0, clip.duration),
    videoFadeOut: clamp(clip.videoFadeOut, 0, clip.duration),
  };
}

/**
 * Keyframe times are absolute timeline seconds, so a cut gives each half only the keyframes
 * inside its own range. The cut frame (if any) belongs to both halves.
 */
function sliceKeyframes(
  keyframes: Clip['keyframes'],
  start: number,
  end: number,
): Clip['keyframes'] {
  const slice = (frames: Keyframe[] | undefined) => {
    const kept = frames?.filter(
      (frame) => frame.time >= start - EPSILON && frame.time <= end + EPSILON,
    );
    return kept && kept.length > 0 ? kept.map((frame) => ({ ...frame })) : undefined;
  };
  return { scale: slice(keyframes.scale), x: slice(keyframes.x), y: slice(keyframes.y) };
}

/**
 * Split at a timeline time. Both halves keep their source offset so decoding stays continuous
 * across the cut; fades and keyframes are clipped to their half.
 */
export function splitClip(project: Project, clipId: string, time: number): Project {
  const track = project.tracks.find((candidate) =>
    candidate.clips.some((clip) => clip.id === clipId),
  );
  const clip = track?.clips.find((candidate) => candidate.id === clipId);
  if (!track || !clip || !Number.isFinite(time)) return project;

  const local = time - clip.start;
  if (local <= MIN_CLIP_DURATION || local >= clip.duration - MIN_CLIP_DURATION) return project;

  const end = clip.start + clip.duration;
  const left = clampFades({
    ...clip,
    duration: local,
    fadeOut: 0,
    videoFadeOut: 0,
    keyframes: sliceKeyframes(clip.keyframes, clip.start, time),
  });
  const right = clampFades({
    ...clip,
    id: crypto.randomUUID(),
    start: time,
    duration: clip.duration - local,
    sourceIn: clip.sourceIn + local,
    fadeIn: 0,
    videoFadeIn: 0,
    crossfade: undefined,
    keyframes: sliceKeyframes(clip.keyframes, time, end),
  });
  const clips = sortedClips(
    reconcileCrossfades([...track.clips.filter((c) => c.id !== clipId), left, right]),
  );
  return withTrack(project, track.id, () => ({ ...track, clips }));
}

export type TrimEdge = 'start' | 'end';
/** Trim by dragging an edge; the source stays locked to the timeline. */
export function trimClip(project: Project, clipId: string, edge: TrimEdge, time: number): Project {
  if (!Number.isFinite(time)) return project;
  return mapClip(project, clipId, (clip) => {
    let next: Clip;
    if (edge === 'start') {
      const end = clip.start + clip.duration;
      const start = clamp(time, 0, end - MIN_CLIP_DURATION);
      const delta = start - clip.start;
      if (Math.abs(delta) < EPSILON) return clip;
      next = {
        ...clip,
        start,
        duration: clip.duration - delta,
        sourceIn: Math.max(0, clip.sourceIn + delta),
        crossfade: undefined,
      };
    } else {
      const duration = Math.max(MIN_CLIP_DURATION, time - clip.start);
      if (Math.abs(duration - clip.duration) < EPSILON) return clip;
      next = { ...clip, duration };
    }
    return next;
  });
}

/** Audio clip volume, clamped to 0..1. */
export function setClipVolume(project: Project, clipId: string, volume: number): Project {
  const nextVolume = clamp(finite(volume, 1), 0, 1);
  return mapClip(project, clipId, (clip) =>
    Math.abs(clip.volume - nextVolume) < EPSILON ? clip : { ...clip, volume: nextVolume },
  );
}

export interface ClipFades {
  fadeIn: number;
  fadeOut: number;
}

/**
 * Fades are stored per clip kind: audio clips ramp their volume (`fadeIn`/`fadeOut`), visual
 * clips ramp against black (`videoFadeIn`/`videoFadeOut`).
 */
export function setClipFades(project: Project, clipId: string, fades: Partial<ClipFades>): Project {
  return mapClip(project, clipId, (clip) => {
    const max = Math.max(0, clip.duration);
    const fadeIn = clamp(
      finite(fades.fadeIn ?? (clip.kind === 'audio' ? clip.fadeIn : clip.videoFadeIn)),
      0,
      max,
    );
    const fadeOut = clamp(
      finite(fades.fadeOut ?? (clip.kind === 'audio' ? clip.fadeOut : clip.videoFadeOut)),
      0,
      max,
    );
    if (clip.kind === 'audio') {
      if (Math.abs(clip.fadeIn - fadeIn) < EPSILON && Math.abs(clip.fadeOut - fadeOut) < EPSILON) {
        return clip;
      }
      return { ...clip, fadeIn, fadeOut };
    }
    if (
      Math.abs(clip.videoFadeIn - fadeIn) < EPSILON &&
      Math.abs(clip.videoFadeOut - fadeOut) < EPSILON
    ) {
      return clip;
    }
    return { ...clip, videoFadeIn: fadeIn, videoFadeOut: fadeOut };
  });
}

/** Merge a partial transform, keeping values inside sensible ranges. */
export function setClipTransform(
  project: Project,
  clipId: string,
  patch: Partial<Transform>,
): Project {
  return mapClip(project, clipId, (clip) => {
    const next: Transform = {
      ...clip.transform,
      ...patch,
    };
    next.opacity = clamp(finite(next.opacity, 1), 0, 1);
    next.scale = Math.max(0.01, finite(next.scale, 1));
    next.width = Math.max(1, finite(next.width, clip.transform.width));
    next.height = Math.max(1, finite(next.height, clip.transform.height));
    next.radius = Math.max(0, finite(next.radius, 0));
    next.x = finite(next.x, 0);
    next.y = finite(next.y, 0);
    next.rotation = finite(next.rotation, 0);

    const same = (Object.keys(next) as Array<keyof Transform>).every(
      (key) => Math.abs(next[key] - clip.transform[key]) < EPSILON,
    );
    return same ? clip : { ...clip, transform: next };
  });
}

/**
 * Create a smooth crossfade between two adjacent clips on one track. The incoming clip moves
 * earlier by the overlap (and later clips ripple with it), so total duration shortens by the
 * fade length. Rendering reads `clip.crossfade` from the incoming clip.
 */
export function addCrossfade(
  project: Project,
  trackId: string,
  leftClipId: string,
  rightClipId: string,
  duration: number,
): Project {
  const track = project.tracks.find((candidate) => candidate.id === trackId);
  if (!track || track.locked) return project;

  const clips = sortedClips(track.clips);
  const leftIndex = clips.findIndex((clip) => clip.id === leftClipId);
  const rightIndex = clips.findIndex((clip) => clip.id === rightClipId);
  if (leftIndex === -1 || rightIndex !== leftIndex + 1) return project;

  const left = clips[leftIndex];
  const right = clips[rightIndex];
  if (!left || !right) return project;

  const requested = finite(duration, 0);
  if (requested <= 0) return removeCrossfade(project, rightClipId);

  const existing = right.crossfade ?? 0;
  const gap = right.start - (left.start + left.duration);
  if (Math.abs(gap + existing) > EPSILON) return project;

  const limit = Math.min(left.duration, right.duration);
  if (limit <= MIN_CLIP_DURATION) return project;
  const nextDuration = clamp(requested, MIN_CLIP_DURATION, limit);
  const delta = nextDuration - existing;
  if (Math.abs(delta) < EPSILON) return project;

  const nextStart = right.start - delta;
  if (nextStart < -EPSILON) return project;

  const updated = clips.map((clip, index) => {
    if (index === rightIndex) {
      return { ...clip, start: Math.max(0, nextStart), crossfade: nextDuration };
    }
    if (index > rightIndex) return { ...clip, start: Math.max(0, clip.start - delta) };
    return clip;
  });

  return withTrack(project, track.id, () => ({ ...track, clips: updated }));
}

/**
 * Remove the crossfade attached to `clipId` (the incoming/right clip), restoring the original
 * spacing and rippling later clips forward by the same amount.
 */
export function removeCrossfade(project: Project, clipId: string): Project {
  const track = project.tracks.find((candidate) =>
    candidate.clips.some((clip) => clip.id === clipId),
  );
  const clips = track ? sortedClips(track.clips) : [];
  const index = clips.findIndex((clip) => clip.id === clipId);
  const clip = clips[index];
  if (!track || !clip) return project;
  const duration = clip.crossfade ?? 0;
  if (duration <= 0) return project;

  const updated = clips.map((candidate, candidateIndex) => {
    if (candidateIndex === index) {
      return { ...candidate, start: candidate.start + duration, crossfade: undefined };
    }
    if (candidateIndex > index) return { ...candidate, start: candidate.start + duration };
    return candidate;
  });
  return withTrack(project, track.id, () => ({ ...track, clips: updated }));
}

/** Delete a clip and close the gap it leaves on its own track. */
export function rippleDelete(project: Project, clipId: string): Project {
  const track = project.tracks.find((candidate) =>
    candidate.clips.some((clip) => clip.id === clipId),
  );
  const clip = track?.clips.find((candidate) => candidate.id === clipId);
  if (!track || !clip) return project;

  const clips = sortedClips(
    reconcileCrossfades(
      track.clips
        .filter((candidate) => candidate.id !== clipId)
        .map((candidate) =>
          candidate.start >= clip.start + clip.duration - EPSILON
            ? { ...candidate, start: Math.max(0, candidate.start - clip.duration) }
            : candidate,
        ),
    ),
  );
  return withTrack(project, track.id, () => ({ ...track, clips }));
}

/** Duplicate a clip directly after itself on the same track. */
export function duplicateClip(project: Project, clipId: string): Project {
  const track = project.tracks.find((candidate) =>
    candidate.clips.some((clip) => clip.id === clipId),
  );
  const clip = track?.clips.find((candidate) => candidate.id === clipId);
  if (!track || !clip) return project;

  const copy: Clip = {
    ...clip,
    id: crypto.randomUUID(),
    name: `${clip.name} copy`,
    start: clip.start + clip.duration,
    crossfade: undefined,
    transform: { ...clip.transform },
    effects: { ...clip.effects },
    keyframes: {
      scale: clip.keyframes.scale?.map((keyframe) => ({ ...keyframe })),
      x: clip.keyframes.x?.map((keyframe) => ({ ...keyframe })),
      y: clip.keyframes.y?.map((keyframe) => ({ ...keyframe })),
    },
  };
  const clips = sortedClips(reconcileCrossfades([...track.clips, copy]));
  return withTrack(project, track.id, () => ({ ...track, clips }));
}

/** Replace the Effects-lane zoom blocks. Additive op for the shell inspector. */
export function setProjectZooms(project: Project, zooms: ZoomSegment[]): Project {
  return { ...project, zooms, updatedAt: new Date().toISOString() };
}

/** Replace the timeline blur/redaction blocks. Additive op for the shell inspector. */
export function setProjectBlurs(project: Project, blurs: BlurBlock[]): Project {
  return { ...project, blurs, updatedAt: new Date().toISOString() };
}

/**
 * Replace the editable keystroke overlay blocks. Generated blocks are namespaced
 * by clip, so this op stays the single commit for "add keys from telemetry".
 */
export function setProjectKeystrokes(project: Project, keystrokes: KeystrokeChip[]): Project {
  return {
    ...project,
    keystrokes: [...keystrokes].sort((a, b) => a.start - b.start),
    updatedAt: new Date().toISOString(),
  };
}

/** Patch the overlay presentation without touching the blocks. */
export function updateKeystrokeStyle(
  project: Project,
  patch: Partial<KeystrokeOverlayStyle>,
): Project {
  if (Object.keys(patch).length === 0) return project;
  return {
    ...project,
    keystrokeStyle: { ...DEFAULT_KEYSTROKE_STYLE, ...project.keystrokeStyle, ...patch },
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Replace the whole caption track. Transcription generates every caption in
 * one pass, so this is the single undo entry for "Generate captions".
 */
export function setProjectCaptions(project: Project, captions: Caption[]): Project {
  return {
    ...project,
    captions: [...captions].sort((a, b) => a.start - b.start),
    updatedAt: new Date().toISOString(),
  };
}

/** Patch one caption in place, preserving word timings supplied by the editor. */
export function updateCaption(
  project: Project,
  captionId: string,
  patch: Partial<Caption>,
): Project {
  if (!project.captions.some((caption) => caption.id === captionId)) return project;
  return {
    ...project,
    captions: project.captions.map((caption) =>
      caption.id === captionId ? { ...caption, ...patch } : caption,
    ),
    updatedAt: new Date().toISOString(),
  };
}
