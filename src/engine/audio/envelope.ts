import type { Clip, Project, Track } from '@/state/schema';

const EPSILON = 1e-9;

/** Timeline window in seconds. */
export interface AudioRange {
  start: number;
  end: number;
}

/**
 * One clip that contributes PCM to the mixdown. Times are timeline seconds;
 * the exporter maps the output window to `range.start` so the same placement
 * works for a full project or a trimmed export range.
 */
export interface AudioPlacement {
  clipId: string;
  clipName: string;
  trackId: string;
  assetId: string;
  kind: 'audio' | 'video';
  start: number;
  end: number;
  sourceIn: number;
  volume: number;
  /** Seconds of gain ramp at the start/end, from the schema. */
  fadeIn: number;
  fadeOut: number;
  /** Equal-power ramp caused by the overlap with the previous clip. */
  crossfadeIn: number;
  /** Equal-power ramp caused by the overlap with the next clip. */
  crossfadeOut: number;
  muted: boolean;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Length of the crossfade between two neighbours. Only the explicit
 * `Clip.crossfade` contract is used: the incoming clip starts earlier than the
 * previous one ends by exactly that overlap. Legacy touching-clip fades are a
 * visual convention and do not change the audio mix.
 */
export function audioCrossfadeSeconds(previous: Clip, next: Clip): number {
  const overlap = previous.start + previous.duration - next.start;
  const declared = next.crossfade ?? 0;
  if (!(declared > EPSILON) || !(overlap > EPSILON)) return 0;
  return Math.min(declared, overlap, previous.duration, next.duration);
}

function placementFor(
  clip: Clip,
  track: Track,
  crossfadeIn: number,
  crossfadeOut: number,
): AudioPlacement | null {
  if (!clip.mediaId || clip.muted || clip.volume <= 0 || clip.duration <= 0) return null;
  if (clip.kind === 'image') return null;
  if (!(clip.kind === 'audio' || track.kind === 'video')) return null;
  return {
    clipId: clip.id,
    clipName: clip.name,
    trackId: track.id,
    assetId: clip.mediaId,
    kind: track.kind === 'audio' ? 'audio' : 'video',
    start: clip.start,
    end: clip.start + clip.duration,
    sourceIn: clip.sourceIn,
    volume: Math.max(0, clip.volume),
    fadeIn: Math.max(0, Math.min(clip.fadeIn, clip.duration)),
    fadeOut: Math.max(0, Math.min(clip.fadeOut, clip.duration)),
    crossfadeIn: Math.max(0, Math.min(crossfadeIn, clip.duration)),
    crossfadeOut: Math.max(0, Math.min(crossfadeOut, clip.duration)),
    muted: clip.muted,
  };
}

/**
 * Collect every audible placement inside `range`. Audio tracks and video
 * clips that carry a media asset both count; muted tracks and clips are
 * dropped. The array is sorted by start time, then by track order.
 */
export function collectAudioPlacements(project: Project, range?: AudioRange): AudioPlacement[] {
  const placements: AudioPlacement[] = [];
  for (const track of project.tracks) {
    if (track.muted) continue;
    let crossfadeIn = 0;
    for (let index = 0; index < track.clips.length; index += 1) {
      const clip = track.clips[index];
      if (!clip) continue;
      const next = track.clips[index + 1];
      const crossfadeOut = next ? audioCrossfadeSeconds(clip, next) : 0;
      const placement = placementFor(clip, track, crossfadeIn, crossfadeOut);
      crossfadeIn = crossfadeOut;
      if (!placement) continue;
      if (range && (placement.end <= range.start || placement.start >= range.end)) continue;
      placements.push(placement);
    }
  }
  placements.sort((a, b) => a.start - b.start);
  return placements;
}

/**
 * Gain applied to one placement at timeline time `t`, combining volume, the
 * schema fade envelopes and equal-power crossfades. Returns 0 outside the
 * placement so callers can sum placements blindly.
 */
export function clipGainAt(placement: AudioPlacement, t: number): number {
  if (!(t >= placement.start && t < placement.end)) return 0;
  if (placement.muted || placement.volume <= 0) return 0;

  let gain = placement.volume;
  const elapsed = t - placement.start;
  const remaining = placement.end - t;

  if (placement.fadeIn > 0) gain *= clamp01(elapsed / placement.fadeIn);
  if (placement.fadeOut > 0) gain *= clamp01(remaining / placement.fadeOut);

  if (placement.crossfadeIn > 0 && elapsed < placement.crossfadeIn) {
    gain *= Math.sin((Math.PI / 2) * clamp01(elapsed / placement.crossfadeIn));
  }
  if (placement.crossfadeOut > 0 && remaining < placement.crossfadeOut) {
    gain *= Math.cos(
      (Math.PI / 2) * clamp01((placement.crossfadeOut - remaining) / placement.crossfadeOut),
    );
  }

  return gain;
}

/** Source-media interval needed to render a placement over a timeline window. */
export function placementSourceRange(
  placement: AudioPlacement,
  timelineStart: number,
  timelineEnd: number,
): { start: number; end: number } | null {
  const from = Math.max(placement.start, timelineStart);
  const to = Math.min(placement.end, timelineEnd);
  if (!(to > from)) return null;
  const start = Math.max(0, placement.sourceIn + (from - placement.start));
  const end = placement.sourceIn + (to - placement.start);
  if (!(end > start)) return null;
  return { start, end };
}

/** Smallest useful decode window: never ask the decoder for fewer than this. */
export function normalizeAudioRange(project: Project, range?: AudioRange): AudioRange {
  let duration = 0;
  for (const track of project.tracks) {
    for (const clip of track.clips) {
      duration = Math.max(duration, clip.start + clip.duration);
    }
  }
  duration = Math.max(duration, 1);
  const start = clamp(Number.isFinite(range?.start) ? (range?.start ?? 0) : 0, 0, duration);
  const end = clamp(Number.isFinite(range?.end) ? (range?.end ?? duration) : duration, 0, duration);
  return end > start ? { start, end } : { start: 0, end: duration };
}
