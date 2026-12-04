import type { Project, Track } from '@/state/schema';
import {
  type AudioPlacement,
  clipGainAt,
  collectAudioPlacements,
  placementSourceRange,
} from './envelope';

/**
 * Pure preview-audio planner.
 *
 * Given a project and a timeline window, `planAudioWindow` returns the clips
 * that should be audible, where they start inside their source media, and a
 * piecewise-linear gain envelope. The envelope is deliberately plain data so
 * the Web Audio scheduler and the tests share one implementation.
 *
 * Fades and equal-power crossfades come from `envelope.ts`, the same module
 * the export mixdown uses, so preview and export agree on levels.
 */

/** One point on a linear gain ramp. `time` is relative to the planned segment. */
export interface GainPoint {
  time: number;
  gain: number;
}

export interface PlannedAudioClip {
  clipId: string;
  clipName: string;
  trackId: string;
  /** Media asset id (OPFS key). */
  assetId: string;
  /** Timeline second where this scheduled segment starts (clipped to the window). */
  start: number;
  /** Timeline second where it ends (clipped to the window). */
  end: number;
  /** Segment length on the timeline, in seconds. */
  duration: number;
  /** Source-media second that maps to `start`. */
  sourceStart: number;
  /** Source-media second that maps to `end`. */
  sourceEnd: number;
  /** Timeline seconds of source audio available for this segment. */
  sourceDuration: number;
  /** Placement volume × track volume, before fades. */
  gain: number;
  /** Linear gain envelope, times relative to `start`. Always starts at time 0. */
  envelope: GainPoint[];
}

export interface AudioPlan {
  /** First timeline second covered by the plan. */
  from: number;
  /** Exclusive end of the plan. */
  to: number;
  clips: PlannedAudioClip[];
}

/** Optional per-track mix fields the timeline stores on top of the schema. */
interface TrackMixExtras {
  solo?: boolean;
  volume?: number;
}

const ENVELOPE_TOLERANCE = 0.003;
const ENVELOPE_MAX_DEPTH = 9;
const MIN_ENVELOPE_STEP = 0.004;
const GAIN_EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Linear track gain stored by the timeline. Missing or invalid means unity. */
export function trackVolume(track: Track | undefined): number {
  if (!track) return 1;
  const value = (track as Track & TrackMixExtras).volume;
  if (typeof value !== 'number' || !Number.isFinite(value)) return 1;
  return clamp(value, 0, 2);
}

/** Solo is an additive field the timeline keeps on the track object. */
export function trackSoloed(track: Track): boolean {
  return (track as Track & TrackMixExtras).solo === true;
}

export function hasSoloedTracks(project: Project): boolean {
  return project.tracks.some(trackSoloed);
}

/**
 * A clip contributes audio when it has media bytes, is not an image, and lives
 * either on an audio track or on a video track (screen/webcam/video clips).
 */
function contributesAudio(track: Track, clip: { kind: string; mediaId?: string }): boolean {
  if (!clip.mediaId || clip.kind === 'image') return false;
  return clip.kind === 'audio' || track.kind === 'video';
}

function trackById(project: Project, trackId: string): Track | undefined {
  return project.tracks.find((track) => track.id === trackId);
}

/**
 * Build a piecewise-linear approximation of the placement gain between two
 * timeline times. Fade edges and crossfade edges become breakpoints; intervals
 * whose midpoint deviates from the chord are subdivided until the error is
 * below ~0.3% (AudioParam ramps are linear, so curved equal-power crossfades
 * need a few points).
 */
export function buildClipEnvelope(
  placement: AudioPlacement,
  volume: number,
  start: number,
  end: number,
): GainPoint[] {
  if (!(end > start)) return [];

  const sampleGain = (time: number): number => {
    // At the exact clip end `clipGainAt` returns 0 (for summing). For the
    // envelope we want the left-hand limit so a hard cut does not ramp the
    // whole segment down.
    const sampled = time >= placement.end ? placement.end - GAIN_EPSILON : time;
    const gain = clipGainAt(placement, Math.max(sampled, placement.start)) * volume;
    return gain < 1e-6 ? 0 : gain;
  };

  const absolute: Array<{ time: number; gain: number }> = [
    { time: start, gain: sampleGain(start) },
  ];

  const boundaries = new Set<number>([start, end]);
  const addBoundary = (time: number): void => {
    if (Number.isFinite(time) && time > start + GAIN_EPSILON && time < end - GAIN_EPSILON) {
      boundaries.add(time);
    }
  };
  addBoundary(placement.start);
  addBoundary(placement.end);
  addBoundary(placement.start + placement.fadeIn);
  addBoundary(placement.end - placement.fadeOut);
  addBoundary(placement.start + placement.crossfadeIn);
  addBoundary(placement.end - placement.crossfadeOut);

  const times = [...boundaries].sort((a, b) => a - b);
  for (const time of times) {
    const previous = absolute[absolute.length - 1];
    if (!previous || time <= previous.time + GAIN_EPSILON) continue;
    subdivide(absolute, sampleGain, previous.time, time, 0);
  }

  const last = absolute[absolute.length - 1];
  if (!last) return [];
  if (last.time < end - GAIN_EPSILON) {
    subdivide(absolute, sampleGain, last.time, end, 0);
  }

  return absolute.map((point) => ({ time: point.time - start, gain: point.gain }));
}

function subdivide(
  out: Array<{ time: number; gain: number }>,
  sampleGain: (time: number) => number,
  from: number,
  to: number,
  depth: number,
): void {
  const previous = out[out.length - 1];
  if (!previous) return;
  const right = sampleGain(to);
  const middleTime = (from + to) / 2;
  const middle = sampleGain(middleTime);
  const chord = (previous.gain + right) / 2;

  if (
    depth < ENVELOPE_MAX_DEPTH &&
    to - from > MIN_ENVELOPE_STEP &&
    Math.abs(middle - chord) > ENVELOPE_TOLERANCE
  ) {
    subdivide(out, sampleGain, from, middleTime, depth + 1);
    subdivide(out, sampleGain, middleTime, to, depth + 1);
    return;
  }

  out.push({ time: to, gain: right });
}

/** Sample a gain envelope at `time` (seconds relative to the segment start). */
export function sampleGainEnvelope(points: readonly GainPoint[], time: number): number {
  const first = points[0];
  if (!first) return 0;
  const last = points[points.length - 1];
  if (!last) return 0;
  if (time <= first.time) return first.gain;
  if (time >= last.time) return last.gain;

  for (let index = 1; index < points.length; index += 1) {
    const point = points[index];
    const previous = points[index - 1];
    if (!point || !previous) continue;
    if (time > point.time) continue;
    const span = point.time - previous.time;
    if (span <= 0) return point.gain;
    const ratio = (time - previous.time) / span;
    return previous.gain + (point.gain - previous.gain) * ratio;
  }
  return last.gain;
}

interface PlannedContext {
  project: Project;
  soloed: boolean;
}

function planPlacement(
  context: PlannedContext,
  placement: AudioPlacement,
  from: number,
  to: number,
): PlannedAudioClip | null {
  const track = trackById(context.project, placement.trackId);
  if (!track) return null;
  if (context.soloed && !trackSoloed(track)) return null;

  const start = Math.max(placement.start, from);
  const end = Math.min(placement.end, to);
  if (!(end > start)) return null;

  const span = placementSourceRange(placement, start, end);
  if (!span) return null;

  const volume = trackVolume(track);
  const gain = placement.volume * volume;

  return {
    clipId: placement.clipId,
    clipName: placement.clipName,
    trackId: placement.trackId,
    assetId: placement.assetId,
    start,
    end,
    duration: end - start,
    sourceStart: span.start,
    sourceEnd: span.end,
    sourceDuration: Math.max(0, span.end - span.start),
    gain,
    envelope: buildClipEnvelope(placement, volume, start, end),
  };
}

function planPlacements(
  project: Project,
  placements: AudioPlacement[],
  from: number,
  to: number,
): PlannedAudioClip[] {
  const context: PlannedContext = { project, soloed: hasSoloedTracks(project) };
  const clips: PlannedAudioClip[] = [];
  for (const placement of placements) {
    const planned = planPlacement(context, placement, from, to);
    if (planned) clips.push(planned);
  }
  clips.sort(
    (a, b) =>
      a.start - b.start || a.trackId.localeCompare(b.trackId) || a.clipId.localeCompare(b.clipId),
  );
  return clips;
}

/**
 * Clips audible in `[from, from + horizon)`.
 *
 * The window is clipped on both sides: a clip already playing starts at `from`
 * with a matching `sourceStart`, and one that starts inside the window keeps
 * its own start. Muted tracks and clips are dropped; when any track is soloed,
 * only soloed tracks survive. Video-clip audio is included.
 */
export function planAudioWindow(project: Project, from: number, horizon: number): AudioPlan {
  const start = Math.max(0, finite(from, 0));
  const span = Math.max(0, finite(horizon, 0));
  const end = start + span;
  if (!(span > 0)) return { from: start, to: start, clips: [] };

  const placements = collectAudioPlacements(project, { start, end });
  return { from: start, to: end, clips: planPlacements(project, placements, start, end) };
}

/**
 * Re-plan a single clip over `[from, to)`. Playback uses this after a live
 * gain edit or when a decode completes, so the scheduled node always reflects
 * the current project. Returns `null` when the clip is no longer audible.
 */
export function planAudioSegment(
  project: Project,
  clipId: string,
  from: number,
  to: number,
): PlannedAudioClip | null {
  if (!(to > from)) return null;
  const placements = collectAudioPlacements(project, { start: from, end: to });
  const placement = placements.find((candidate) => candidate.clipId === clipId);
  if (!placement) return null;
  const context: PlannedContext = { project, soloed: hasSoloedTracks(project) };
  return planPlacement(context, placement, from, to);
}

/**
 * Parts of the project that change how clips map to time. Any difference means
 * scheduled sources must be replaced (seek-like restart).
 */
export function audioStructureKey(project: Project): string {
  const parts: Array<Array<string | number>> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!contributesAudio(track, clip)) continue;
      parts.push([
        track.id,
        track.kind,
        clip.id,
        clip.kind,
        clip.start,
        clip.duration,
        clip.sourceIn,
        clip.mediaId ?? '',
      ]);
    }
  }
  return JSON.stringify(parts);
}

/**
 * Track/clip mute and solo state. A difference means a clip may enter or leave
 * the audible set, so the scheduler has to restart rather than tweak gains.
 */
export function audioAudibilityKey(project: Project): string {
  const tracks = project.tracks.map((track) => [
    track.id,
    track.muted,
    trackSoloed(track),
    trackVolume(track) <= 0,
  ]);
  const clips: Array<Array<string | boolean>> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!contributesAudio(track, clip)) continue;
      clips.push([clip.id, clip.muted, clip.volume <= 0]);
    }
  }
  return JSON.stringify([tracks, clips]);
}

/** Levels, fades and crossfade lengths; these can be applied to live GainNodes. */
export function audioGainKey(project: Project): string {
  const tracks = project.tracks.map((track) => [track.id, trackVolume(track)]);
  const clips: Array<Array<string | number>> = [];
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      if (!contributesAudio(track, clip)) continue;
      clips.push([clip.id, clip.volume, clip.fadeIn, clip.fadeOut, clip.crossfade ?? 0]);
    }
  }
  return JSON.stringify([tracks, clips]);
}
