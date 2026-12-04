import {
  type Background,
  PROJECT_VERSION,
  type Project,
  type Track,
  type TrackKind,
} from './schema';

export const DEFAULT_CANVAS: Project['canvas'] = { width: 1920, height: 1080, fps: 60 };

export const DEFAULT_BACKGROUND: Background = {
  type: 'gradient',
  from: '#0e2a24',
  to: '#070b12',
  angle: 135,
  blur: 0,
};

const TRACK_NAMES: Record<TrackKind, string> = { video: 'Video', audio: 'Audio' };

export function createTrack(kind: TrackKind, position: number, id?: string): Track {
  return {
    id: id ?? crypto.randomUUID(),
    kind,
    name: `${TRACK_NAMES[kind]} ${position}`,
    muted: false,
    locked: false,
    clips: [],
  };
}

/**
 * A blank project ready for imports. It ships with one video and one audio track so the
 * timeline has a drop target, but no clips and no hidden media.
 */
export function createEmptyProject(
  name = 'Untitled project',
  now = new Date().toISOString(),
): Project {
  const trimmed = name.trim() || 'Untitled project';
  return {
    version: PROJECT_VERSION,
    id: crypto.randomUUID(),
    name: trimmed,
    createdAt: now,
    updatedAt: now,
    canvas: { ...DEFAULT_CANVAS },
    background: { ...DEFAULT_BACKGROUND },
    tracks: [createTrack('video', 1), createTrack('audio', 1)],
    captions: [],
  };
}
