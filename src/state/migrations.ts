import { CURSOR_STYLES, type CursorStyle } from '@/engine/autoedit/types';
import {
  type Background,
  type Caption,
  type CaptionWord,
  type Clip,
  type ClipEffects,
  type ClipKind,
  type Easing,
  type Keyframe,
  type KeystrokeChip,
  type KeystrokeOverlayStyle,
  type KeystrokePosition,
  PROJECT_VERSION,
  type Project,
  type Track,
  type TrackKind,
  type Transform,
} from './schema';

const CLIP_KINDS: readonly ClipKind[] = ['screen', 'webcam', 'video', 'image', 'audio'];
const EASINGS: readonly Easing[] = ['linear', 'easeInOut'];
const BACKGROUND_TYPES: readonly Background['type'][] = ['gradient', 'color', 'image', 'video'];

/** Thrown when stored or imported JSON cannot become a valid project. */
export class ProjectLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ProjectLoadError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function number(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function normalizeTransform(raw: unknown, canvas: Project['canvas']): Transform {
  const value = isRecord(raw) ? raw : {};
  return {
    x: number(value.x, 0),
    y: number(value.y, 0),
    width: Math.max(1, number(value.width, canvas.width)),
    height: Math.max(1, number(value.height, canvas.height)),
    scale: Math.max(0.01, number(value.scale, 1)),
    rotation: number(value.rotation, 0),
    opacity: clamp(number(value.opacity, 1), 0, 1),
    radius: Math.max(0, number(value.radius, 0)),
  };
}

function normalizeEffects(raw: unknown, kind: ClipKind): ClipEffects {
  const value = isRecord(raw) ? raw : {};
  const effects: ClipEffects = {
    cursor: flag(value.cursor, kind === 'screen'),
    motionBlur: clamp(number(value.motionBlur, 0), 0, 1),
  };
  const style = value.cursorStyle;
  if (typeof style === 'string' && CURSOR_STYLES.includes(style as CursorStyle)) {
    effects.cursorStyle = style as CursorStyle;
  }
  const size = number(value.cursorSize, Number.NaN);
  if (Number.isFinite(size)) effects.cursorSize = clamp(size, 0.2, 4);
  const idleHide = number(value.cursorIdleHide, Number.NaN);
  if (Number.isFinite(idleHide)) effects.cursorIdleHide = clamp(idleHide, 0.1, 10);
  return effects;
}

function normalizeKeyframes(raw: unknown): Array<Keyframe<number>> | undefined {
  if (!Array.isArray(raw)) return undefined;
  const keyframes: Array<Keyframe<number>> = [];
  for (const entry of raw) {
    if (!isRecord(entry)) continue;
    const time = number(entry.time, Number.NaN);
    const value = number(entry.value, Number.NaN);
    if (!Number.isFinite(time) || !Number.isFinite(value)) continue;
    const easing = EASINGS.includes(entry.easing as Easing) ? (entry.easing as Easing) : undefined;
    keyframes.push(easing ? { time, value, easing } : { time, value });
  }
  keyframes.sort((a, b) => a.time - b.time);
  return keyframes.length > 0 ? keyframes : undefined;
}

function normalizeClip(raw: unknown, canvas: Project['canvas']): Clip {
  const value = isRecord(raw) ? raw : {};
  const kind = CLIP_KINDS.includes(value.kind as ClipKind) ? (value.kind as ClipKind) : 'video';
  const duration = Math.max(0.05, number(value.duration, 1));
  const keyframes = isRecord(value.keyframes) ? value.keyframes : {};
  const crossfade = number(value.crossfade, 0);

  const clip: Clip = {
    ...(value as unknown as Clip),
    id: text(value.id, crypto.randomUUID()),
    name: text(value.name, kind === 'audio' ? 'Audio' : 'Clip'),
    kind,
    start: Math.max(0, number(value.start, 0)),
    duration,
    sourceIn: Math.max(0, number(value.sourceIn, 0)),
    transform: normalizeTransform(value.transform, canvas),
    keyframes: {
      scale: normalizeKeyframes(keyframes.scale),
      x: normalizeKeyframes(keyframes.x),
      y: normalizeKeyframes(keyframes.y),
    },
    volume: clamp(number(value.volume, 1), 0, 1),
    fadeIn: Math.max(0, number(value.fadeIn, 0)),
    fadeOut: Math.max(0, number(value.fadeOut, 0)),
    videoFadeIn: Math.max(0, number(value.videoFadeIn, 0)),
    videoFadeOut: Math.max(0, number(value.videoFadeOut, 0)),
    muted: flag(value.muted, false),
    effects: normalizeEffects(value.effects, kind),
  };
  if (typeof value.mediaId === 'string' && value.mediaId.length > 0) clip.mediaId = value.mediaId;
  if (crossfade > 0) clip.crossfade = crossfade;
  else delete clip.crossfade;
  return clip;
}

function normalizeTrack(raw: unknown, index: number, canvas: Project['canvas']): Track {
  const value = isRecord(raw) ? raw : {};
  const kind: TrackKind = value.kind === 'audio' ? 'audio' : 'video';
  const clips = Array.isArray(value.clips)
    ? value.clips.map((clip) => normalizeClip(clip, canvas)).sort((a, b) => a.start - b.start)
    : [];
  return {
    ...(value as unknown as Track),
    id: text(value.id, crypto.randomUUID()),
    kind,
    name: text(value.name, kind === 'video' ? `Video ${index + 1}` : `Audio ${index + 1}`),
    muted: flag(value.muted, false),
    locked: flag(value.locked, false),
    clips,
  };
}

function normalizeBackground(raw: unknown): Background {
  const value = isRecord(raw) ? raw : {};
  const background: Background = {
    type: BACKGROUND_TYPES.includes(value.type as Background['type'])
      ? (value.type as Background['type'])
      : 'gradient',
    from: text(value.from, '#0e2a24'),
    to: text(value.to, '#070b12'),
    angle: number(value.angle, 135),
    blur: Math.max(0, number(value.blur, 0)),
  };
  if (typeof value.url === 'string' && value.url.length > 0) background.url = value.url;
  return background;
}

function normalizeWord(raw: unknown): CaptionWord | null {
  if (!isRecord(raw)) return null;
  const start = number(raw.start, Number.NaN);
  const end = number(raw.end, Number.NaN);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  return { text: text(raw.text, ''), start, end };
}

function normalizeCaption(raw: unknown): Caption | null {
  if (!isRecord(raw)) return null;
  const start = Math.max(0, number(raw.start, 0));
  const end = Math.max(start, number(raw.end, start));
  const words = Array.isArray(raw.words)
    ? raw.words.map(normalizeWord).filter((word): word is CaptionWord => word !== null)
    : [];
  return {
    ...(raw as unknown as Caption),
    id: text(raw.id, crypto.randomUUID()),
    start,
    end,
    text: text(raw.text, ''),
    words,
  };
}

const KEYSTROKE_KINDS = new Set(['shortcut', 'typing', 'key']);
const KEYSTROKE_POSITIONS: readonly KeystrokePosition[] = [
  'bottom-left',
  'bottom-center',
  'bottom-right',
  'top-left',
  'top-right',
];

function normalizeKeystroke(raw: unknown): KeystrokeChip | null {
  if (!isRecord(raw)) return null;
  const start = Math.max(0, number(raw.start, 0));
  const end = Math.max(start + 0.05, number(raw.end, start + 0.5));
  const keys = Array.isArray(raw.keys)
    ? raw.keys.filter((key): key is string => typeof key === 'string' && key.length > 0)
    : [];
  const label = text(raw.text, keys.join(' ')).trim();
  if (label.length === 0) return null;
  const modifiersRaw = isRecord(raw.modifiers) ? raw.modifiers : {};
  const kind = KEYSTROKE_KINDS.has(String(raw.kind)) ? (raw.kind as KeystrokeChip['kind']) : 'key';
  return {
    id: text(raw.id, crypto.randomUUID()),
    start,
    end,
    text: label,
    kind,
    keys: keys.length > 0 ? keys : [label],
    modifiers: {
      ctrl: flag(modifiersRaw.ctrl, false),
      shift: flag(modifiersRaw.shift, false),
      alt: flag(modifiersRaw.alt, false),
      meta: flag(modifiersRaw.meta, false),
    },
    keyCount: Math.max(1, Math.floor(number(raw.keyCount, 1))),
  };
}

function normalizeKeystrokeStyle(raw: unknown): KeystrokeOverlayStyle | undefined {
  if (!isRecord(raw)) return undefined;
  const position = KEYSTROKE_POSITIONS.includes(raw.position as KeystrokePosition)
    ? (raw.position as KeystrokePosition)
    : 'bottom-left';
  return {
    enabled: flag(raw.enabled, true),
    position,
    size: clamp(number(raw.size, 30), 10, 120),
    opacity: clamp(number(raw.opacity, 0.92), 0, 1),
  };
}

/** Fill defaults without discarding unknown fields, so future versions survive a round-trip. */
export function normalizeProject(raw: Record<string, unknown>): Project {
  const now = new Date().toISOString();
  const canvasRaw = isRecord(raw.canvas) ? raw.canvas : {};
  const canvas: Project['canvas'] = {
    width: Math.max(1, number(canvasRaw.width, 1920)),
    height: Math.max(1, number(canvasRaw.height, 1080)),
    fps: clamp(number(canvasRaw.fps, 60), 1, 240),
  };
  const tracks = Array.isArray(raw.tracks)
    ? raw.tracks.map((track, index) => normalizeTrack(track, index, canvas))
    : [];
  // Invariant: every video track is listed above every audio track.
  tracks.sort((a, b) => (a.kind === 'video' ? 0 : 1) - (b.kind === 'video' ? 0 : 1));
  const captions = Array.isArray(raw.captions)
    ? raw.captions
        .map(normalizeCaption)
        .filter((caption): caption is Caption => caption !== null)
        .sort((a, b) => a.start - b.start)
    : [];
  const keystrokes = Array.isArray(raw.keystrokes)
    ? raw.keystrokes
        .map(normalizeKeystroke)
        .filter((chip): chip is KeystrokeChip => chip !== null)
        .sort((a, b) => a.start - b.start)
    : [];
  const keystrokeStyle = normalizeKeystrokeStyle(raw.keystrokeStyle);

  return {
    ...(raw as unknown as Project),
    version: PROJECT_VERSION,
    id: text(raw.id, crypto.randomUUID()),
    name: text(raw.name, 'Untitled project'),
    createdAt: text(raw.createdAt, now),
    updatedAt: text(raw.updatedAt, now),
    canvas,
    background: normalizeBackground(raw.background),
    tracks,
    captions,
    keystrokes,
    ...(keystrokeStyle ? { keystrokeStyle } : {}),
  };
}

export type ProjectMigration = (project: Record<string, unknown>) => Record<string, unknown>;

/**
 * Stepwise migrations keyed by the version they upgrade *from*. Each step must set `version`
 * to the next version. Add new steps without touching old ones.
 */
export const PROJECT_MIGRATIONS: Readonly<Record<number, ProjectMigration>> = {
  0: (project) => ({ ...project, version: 1 }),
};

export function projectVersion(raw: unknown): number {
  if (!isRecord(raw)) return Number.NaN;
  return raw.version === undefined ? 0 : number(raw.version, Number.NaN);
}

/**
 * Upgrade any stored project JSON to the current schema. Unknown fields are preserved and
 * missing fields receive defaults. Throws a user-readable `ProjectLoadError` when the data is
 * damaged or was written by a newer app version.
 */
export function migrateProject(raw: unknown): Project {
  if (!isRecord(raw)) {
    throw new ProjectLoadError('This file does not contain an ezdit project.');
  }

  const rawVersion = raw.version === undefined ? 0 : raw.version;
  if (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion < 0) {
    throw new ProjectLoadError('This project file is damaged: its format version is invalid.');
  }
  let version: number = rawVersion;
  if (version > PROJECT_VERSION) {
    throw new ProjectLoadError(
      'This project was created with a newer version of ezdit. Update the app to open it.',
    );
  }

  let working = raw;
  while (version < PROJECT_VERSION) {
    const migration = PROJECT_MIGRATIONS[version];
    if (!migration) {
      throw new ProjectLoadError(
        `This project uses an unsupported format (version ${version}) that this build cannot open.`,
      );
    }
    working = migration(working);
    const nextVersion: number = typeof working.version === 'number' ? working.version : version + 1;
    if (!Number.isInteger(nextVersion) || nextVersion <= version) {
      throw new ProjectLoadError('This project could not be upgraded to the current format.');
    }
    version = nextVersion;
  }

  return normalizeProject(working);
}

/** Parse JSON before migrating; the message is safe to show in the UI. */
export function migrateProjectJson(json: string): Project {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new ProjectLoadError('This project file is not valid JSON and cannot be opened.');
  }
  return migrateProject(parsed);
}
