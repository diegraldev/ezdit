import type { Clip, Project, Track, TrackKind } from './schema';

const MIN_CLIP = 0.05;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function sortedClips(clips: Clip[]): Clip[] {
  return [...clips].sort((a, b) => a.start - b.start);
}

export function addTrack(project: Project, kind: TrackKind): Project {
  const count = project.tracks.filter((track) => track.kind === kind).length + 1;
  const track: Track = {
    id: crypto.randomUUID(),
    kind,
    name: kind === 'video' ? `Video ${count}` : `Audio ${count}`,
    muted: false,
    locked: false,
    clips: [],
  };
  // Video tracks grow upward, audio tracks downward.
  const index = kind === 'video' ? 0 : project.tracks.length;
  return {
    ...project,
    tracks: [...project.tracks.slice(0, index), track, ...project.tracks.slice(index)],
    updatedAt: new Date().toISOString(),
  };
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

  const nextStart = Math.max(0, start);
  if (source.id === target.id) {
    return {
      ...project,
      tracks: project.tracks.map((track) =>
        track.id === source.id
          ? {
              ...track,
              clips: sortedClips(
                track.clips.map((candidate) =>
                  candidate.id === clipId ? { ...candidate, start: nextStart } : candidate,
                ),
              ),
            }
          : track,
      ),
      updatedAt: new Date().toISOString(),
    };
  }

  return {
    ...project,
    tracks: project.tracks.map((track) => {
      if (track.id === source.id) {
        return { ...track, clips: track.clips.filter((candidate) => candidate.id !== clipId) };
      }
      if (track.id === target.id) {
        return {
          ...track,
          clips: sortedClips([...track.clips, { ...clip, start: nextStart }]),
        };
      }
      return track;
    }),
    updatedAt: new Date().toISOString(),
  };
}

export function updateClip(project: Project, clipId: string, patch: Partial<Clip>): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => {
      if (!track.clips.some((clip) => clip.id === clipId)) return track;
      return {
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === clipId
            ? {
                ...clip,
                ...patch,
                transform: patch.transform
                  ? { ...clip.transform, ...patch.transform }
                  : clip.transform,
                effects: patch.effects ? { ...clip.effects, ...patch.effects } : clip.effects,
              }
            : clip,
        ),
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}

export function updateTrack(
  project: Project,
  trackId: string,
  patch: Partial<Pick<Track, 'name' | 'muted' | 'locked'>>,
): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => (track.id === trackId ? { ...track, ...patch } : track)),
    updatedAt: new Date().toISOString(),
  };
}

export function removeClip(project: Project, clipId: string): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.filter((clip) => clip.id !== clipId),
    })),
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Split at a timeline time. Both halves keep their source offset so decoding
 * stays continuous across the cut.
 */ export function splitClip(project: Project, clipId: string, time: number): Project {
  let changed = false;
  const tracks = project.tracks.map((track) => {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (!clip) return track;
    const local = time - clip.start;
    if (local <= MIN_CLIP || local >= clip.duration - MIN_CLIP) return track;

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
    return { ...track, clips: sortedClips([left, right]) };
  });

  if (!changed) return project;
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

export type TrimEdge = 'start' | 'end';
/** Trim by dragging an edge; the source stays locked to the timeline. */
export function trimClip(project: Project, clipId: string, edge: TrimEdge, time: number): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => {
      const clip = track.clips.find((candidate) => candidate.id === clipId);
      if (!clip) return track;
      let next = clip;
      if (edge === 'start') {
        const end = clip.start + clip.duration;
        const start = clamp(time, 0, end - MIN_CLIP);
        const delta = start - clip.start;
        next = {
          ...clip,
          start,
          duration: clip.duration - delta,
          sourceIn: clip.sourceIn + delta,
        };
      } else {
        const duration = clamp(time - clip.start, MIN_CLIP, Number.POSITIVE_INFINITY);
        next = { ...clip, duration };
      }
      return {
        ...track,
        clips: sortedClips(
          track.clips.map((candidate) => (candidate.id === clipId ? next : candidate)),
        ),
      };
    }),
    updatedAt: new Date().toISOString(),
  };
}
