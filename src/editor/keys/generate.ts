/**
 * Turn stored recording telemetry into editable project content:
 * keystroke overlay blocks and click/typing SFX clips.
 *
 * Pure `(project, clip, telemetry) => project` functions. The shell wraps the
 * result in one undo entry, so "add keys" and "add SFX" are each a single edit.
 */

import { buildKeystrokeChips } from '@/engine/autoedit/keystrokes';
import {
  planSfx,
  SFX_CLICK_ASSET_ID,
  SFX_CLICK_SECONDS,
  SFX_TYPING_ASSET_ID,
  SFX_TYPING_BED_SECONDS,
  type SfxPlanOptions,
} from '@/engine/autoedit/sfx';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import type { Clip, KeystrokeChip, Project, Track } from '@/state/schema';
import { MIN_KEYSTROKE_DURATION, sortedKeystrokes } from './lane';

export const SFX_TRACK_ID = 'track-sfx';
export const SFX_KEYS_TRACK_ID = 'track-sfx-keys';
export const SFX_TRACK_NAME = 'SFX';
export const SFX_KEYS_TRACK_NAME = 'SFX · keys';

/** Shortest SFX clip the schema accepts (state ops reject shorter clips). */
const MIN_SFX_CLIP = 0.05;

export interface KeystrokeGenerateOptions {
  /** Show modifier glyphs (`⌘ K`) instead of words (`Cmd+K`). Defaults to true. */
  glyphs?: boolean;
  /** Drop plain typing chips and keep shortcuts/named keys only. */
  hideTyping?: boolean;
  /** Cap on generated blocks. Defaults to 400. */
  maxChips?: number;
  /** Replace blocks previously generated for this clip. Defaults to true. */
  replaceExisting?: boolean;
}

export interface KeystrokeGenerateResult {
  project: Project;
  added: number;
  removed: number;
}

export interface SfxGenerateOptions {
  /** Plan tuning forwarded to the pure SFX planner. */
  plan?: SfxPlanOptions;
  /** Replace clips previously generated for this clip. Defaults to true. */
  replaceExisting?: boolean;
}

export interface SfxGenerateResult {
  project: Project;
  clicks: number;
  bursts: number;
  removed: number;
  /** `false` when a generated SFX track is locked. */
  ok: boolean;
}

interface ClipWindow {
  start: number;
  end: number;
  sourceIn: number;
}

function windowOf(clip: Clip): ClipWindow {
  const start = Math.max(0, clip.start);
  return { start, end: start + Math.max(0, clip.duration), sourceIn: Math.max(0, clip.sourceIn) };
}

function sourceToTimeline(window: ClipWindow, sourceTime: number): number {
  return window.start - window.sourceIn + sourceTime;
}

function findClip(project: Project, clipId: string): Clip | undefined {
  for (const track of project.tracks) {
    const clip = track.clips.find((candidate) => candidate.id === clipId);
    if (clip) return clip;
  }
  return undefined;
}

function keyPrefix(clipId: string): string {
  return `key-${clipId}-`;
}

/**
 * Build the overlay blocks for a clip's telemetry window. Partially visible
 * chips are clamped to the clip; chips fully outside are dropped.
 */
export function planKeystrokeBlocks(
  clip: Clip,
  telemetry: TelemetryTrack,
  options: KeystrokeGenerateOptions = {},
): KeystrokeChip[] {
  const window = windowOf(clip);
  const chips = buildKeystrokeChips(telemetry, {
    modifierGlyphs: options.glyphs ?? true,
    hideTyping: options.hideTyping ?? false,
    maxChips: Math.max(1, Math.floor(options.maxChips ?? 400)),
  });
  const prefix = keyPrefix(clip.id);
  const blocks: KeystrokeChip[] = [];
  chips.forEach((chip, index) => {
    const mappedStart = sourceToTimeline(window, chip.start);
    const mappedEnd = sourceToTimeline(window, chip.end);
    if (mappedEnd <= window.start || mappedStart >= window.end) return;
    const start = Math.max(window.start, mappedStart);
    const end = Math.max(start + MIN_KEYSTROKE_DURATION, Math.min(window.end, mappedEnd));
    if (end <= start) return;
    blocks.push({ ...chip, id: `${prefix}${index}`, start, end });
  });
  return blocks;
}

/** Add or replace the overlay blocks generated from a clip's telemetry. */
export function applyKeystrokesFromTelemetry(
  project: Project,
  clipId: string,
  telemetry: TelemetryTrack,
  options: KeystrokeGenerateOptions = {},
): KeystrokeGenerateResult {
  const clip = findClip(project, clipId);
  if (!clip) return { project, added: 0, removed: 0 };
  const generated = planKeystrokeBlocks(clip, telemetry, options);
  const replace = options.replaceExisting ?? true;
  const existing = project.keystrokes ?? [];
  const kept = replace
    ? existing.filter((block) => !block.id.startsWith(keyPrefix(clipId)))
    : existing;
  const removed = existing.length - kept.length;
  if (generated.length === 0 && removed === 0) return { project, added: 0, removed: 0 };
  return {
    project: {
      ...project,
      keystrokes: sortedKeystrokes([...kept, ...generated]),
      updatedAt: new Date().toISOString(),
    },
    added: generated.length,
    removed,
  };
}

/** Remove only the blocks generated for one clip; manual blocks stay. */
export function clearKeystrokesForClip(project: Project, clipId: string): KeystrokeGenerateResult {
  const existing = project.keystrokes ?? [];
  const kept = existing.filter((block) => !block.id.startsWith(keyPrefix(clipId)));
  const removed = existing.length - kept.length;
  if (removed === 0) return { project, added: 0, removed: 0 };
  return {
    project: { ...project, keystrokes: kept, updatedAt: new Date().toISOString() },
    added: 0,
    removed,
  };
}

function findSfxTrack(project: Project, id: string, name: string): Track | undefined {
  return (
    project.tracks.find((track) => track.id === id && track.kind === 'audio') ??
    project.tracks.find((track) => track.kind === 'audio' && track.name === name)
  );
}

function ensureSfxTrack(project: Project, id: string, name: string): Project {
  if (findSfxTrack(project, id, name)) return project;
  // Never duplicate an id; a non-audio track with the generated id means the project was edited.
  if (project.tracks.some((track) => track.id === id)) return project;
  const track: Track = {
    id,
    kind: 'audio',
    name,
    muted: false,
    locked: false,
    clips: [],
  };
  const tracks = [...project.tracks];
  // Audio tracks live at the bottom; append after the last one (or at the end).
  let lastAudio = -1;
  for (let index = 0; index < tracks.length; index += 1) {
    if (tracks[index]?.kind === 'audio') lastAudio = index;
  }
  tracks.splice(lastAudio + 1, 0, track);
  return { ...project, tracks, updatedAt: new Date().toISOString() };
}

function sfxClip(
  id: string,
  name: string,
  start: number,
  duration: number,
  mediaId: string,
  sourceIn: number,
  volume: number,
): Clip {
  return {
    id,
    name,
    kind: 'audio',
    start,
    duration,
    sourceIn,
    mediaId,
    transform: { x: 0, y: 0, width: 0, height: 0, scale: 1, rotation: 0, opacity: 1, radius: 0 },
    keyframes: {},
    volume,
    fadeIn: 0.005,
    fadeOut: 0.005,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: false, motionBlur: 0 },
  };
}

function generatedSfxPrefixes(clipId: string): [string, string] {
  return [`sfx-click-${clipId}-`, `sfx-keys-${clipId}-`];
}

/** Remove generated SFX clips for one clip from every track. */
function stripGeneratedSfx(
  project: Project,
  clipId: string,
): { project: Project; removed: number } {
  const [clickPrefix, keysPrefix] = generatedSfxPrefixes(clipId);
  let removed = 0;
  let changed = false;
  const tracks = project.tracks.map((track) => {
    const clips = track.clips.filter((clip) => {
      const generated = clip.id.startsWith(clickPrefix) || clip.id.startsWith(keysPrefix);
      if (generated) removed += 1;
      return !generated;
    });
    if (clips.length === track.clips.length) return track;
    changed = true;
    return { ...track, clips };
  });
  return {
    project: changed ? { ...project, tracks, updatedAt: new Date().toISOString() } : project,
    removed,
  };
}

/**
 * Create editable SFX clips on audio tracks from click and typing telemetry.
 *
 * Clicks land on the "SFX" track; grouped typing bursts land on "SFX · keys".
 * Two tracks keep each lane non-overlapping while both stay ordinary audio
 * clips the user can move, trim or delete.
 */
export function applySfxFromTelemetry(
  project: Project,
  clipId: string,
  telemetry: TelemetryTrack,
  options: SfxGenerateOptions = {},
): SfxGenerateResult {
  const clip = findClip(project, clipId);
  if (!clip) return { project, clicks: 0, bursts: 0, removed: 0, ok: false };
  const window = windowOf(clip);
  const plan = planSfx(telemetry, options.plan);

  let next = project;
  let removed = 0;
  if (options.replaceExisting ?? true) {
    const stripped = stripGeneratedSfx(next, clipId);
    next = stripped.project;
    removed = stripped.removed;
  }

  const clickHits = plan.clicks
    .map((hit) => ({ ...hit, at: sourceToTimeline(window, hit.t) }))
    .filter((hit) => hit.at >= window.start && hit.at + SFX_CLICK_SECONDS <= window.end + 1e-6);

  const typing = plan.bursts
    .map((burst) => {
      const start = sourceToTimeline(window, burst.start);
      const end = sourceToTimeline(window, burst.end);
      const clippedStart = Math.max(window.start, start);
      const clippedEnd = Math.min(window.end, end);
      return { ...burst, start: clippedStart, end: clippedEnd };
    })
    .filter((burst) => burst.end - burst.start >= MIN_SFX_CLIP && burst.keyCount >= 2);

  const hasClicks = clickHits.length > 0;
  const hasTyping = typing.length > 0;
  if (!hasClicks && !hasTyping) {
    return { project: next, clicks: 0, bursts: 0, removed, ok: true };
  }

  if (hasClicks) next = ensureSfxTrack(next, SFX_TRACK_ID, SFX_TRACK_NAME);
  if (hasTyping) next = ensureSfxTrack(next, SFX_KEYS_TRACK_ID, SFX_KEYS_TRACK_NAME);

  const clickTrack = findSfxTrack(next, SFX_TRACK_ID, SFX_TRACK_NAME);
  const keysTrack = findSfxTrack(next, SFX_KEYS_TRACK_ID, SFX_KEYS_TRACK_NAME);
  if (
    (hasClicks && (!clickTrack || clickTrack.locked)) ||
    (hasTyping && (!keysTrack || keysTrack.locked))
  ) {
    return { project: next, clicks: 0, bursts: 0, removed, ok: false };
  }

  const clickClips = clickHits.map((hit, index) =>
    sfxClip(
      `sfx-click-${clipId}-${index}`,
      'Click',
      hit.at,
      Math.min(SFX_CLICK_SECONDS, window.end - hit.at),
      SFX_CLICK_ASSET_ID,
      0,
      hit.gain,
    ),
  );
  const typingClips: Clip[] = [];
  const maxChunk = Math.max(MIN_SFX_CLIP, SFX_TYPING_BED_SECONDS - 0.15);
  typing.forEach((burst, burstIndex) => {
    let cursor = burst.start;
    let chunk = 0;
    while (cursor < burst.end - 1e-6) {
      const duration = Math.min(burst.end - cursor, maxChunk);
      const room = Math.max(0, SFX_TYPING_BED_SECONDS - duration);
      const sourceIn = room <= 0 ? 0 : (burst.sourceIn + chunk * 0.83) % room;
      typingClips.push(
        sfxClip(
          `sfx-keys-${clipId}-${burstIndex}-${chunk}`,
          `Typing · ${burst.keyCount} keys`,
          cursor,
          duration,
          SFX_TYPING_ASSET_ID,
          sourceIn,
          burst.gain,
        ),
      );
      cursor += duration;
      chunk += 1;
    }
  });

  const tracks = next.tracks.map((track) => {
    if (clickTrack && track.id === clickTrack.id && clickClips.length > 0) {
      return { ...track, clips: [...track.clips, ...clickClips].sort((a, b) => a.start - b.start) };
    }
    if (keysTrack && track.id === keysTrack.id && typingClips.length > 0) {
      return {
        ...track,
        clips: [...track.clips, ...typingClips].sort((a, b) => a.start - b.start),
      };
    }
    return track;
  });

  return {
    project: { ...next, tracks, updatedAt: new Date().toISOString() },
    clicks: clickClips.length,
    bursts: typing.length,
    removed,
    ok: true,
  };
}

/** Remove every generated SFX clip for a clip (manual clips untouched). */
export function clearSfxForClip(project: Project, clipId: string): SfxGenerateResult {
  const stripped = stripGeneratedSfx(project, clipId);
  return { project: stripped.project, clicks: 0, bursts: 0, removed: stripped.removed, ok: true };
}
