import type { Project } from '@/state/schema';
import {
  type AudioPlacement,
  type AudioRange,
  collectAudioPlacements,
  normalizeAudioRange,
  placementSourceRange,
} from './envelope';
import { audioFrameCount, mixAudioWindow, normalizeChunkFrames, type PcmWindow } from './mix';

/** The structural part of `AudioBuffer` the mixdown needs. */
export interface DecodedAudio {
  sampleRate: number;
  numberOfChannels: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

export interface MixdownDecodeOptions {
  signal?: AbortSignal;
}

/**
 * Decodes a source window. Implementations must return a buffer whose first
 * sample sits at `Math.floor(start * sampleRate) / sampleRate`, which is what
 * `MediaEngine.decodeAudio` does. Return `null` for assets without audio.
 */
export type MixdownLoader = (
  assetId: string,
  start: number,
  end: number,
  options?: MixdownDecodeOptions,
) => Promise<DecodedAudio | null>;

export interface AudioChunk {
  index: number;
  startFrame: number;
  /** Exclusive end frame. */
  endFrame: number;
  frames: number;
  /** Seconds from the start of the export range. */
  timestamp: number;
  duration: number;
  sampleRate: number;
  /** Planar float PCM, one array per channel. */
  channels: Float32Array[];
}

export interface MixdownSettings {
  range?: AudioRange;
  sampleRate?: number;
  channels?: number;
  /** Encoder chunk length. Defaults to 0.5 s. */
  chunkSeconds?: number;
  /** Decode-window length. Defaults to 8 s so decoders are not restarted per chunk. */
  decodeSeconds?: number;
  masterVolume?: number;
  /** Return false for assets known to be silent (e.g. screen-only video). */
  hasAudio?: (assetId: string) => boolean;
  signal?: AbortSignal;
  onWarning?: (message: string) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function readChannels(decoded: DecodedAudio, channels: number): Float32Array[] {
  const out: Float32Array[] = [];
  const available = Math.max(1, decoded.numberOfChannels);
  for (let channel = 0; channel < channels; channel += 1) {
    const data = decoded.getChannelData(Math.min(channel, available - 1));
    out.push(data ?? new Float32Array(0));
  }
  return out;
}

function warn(settings: MixdownSettings, seen: Set<string>, message: string): void {
  if (seen.has(message)) return;
  seen.add(message);
  settings.onWarning?.(message);
}

/**
 * Streams a bounded, resampled mixdown.
 *
 * Audio is decoded in windows (8 s by default), mixed into encoder-sized chunks
 * (0.5 s), and yielded one chunk at a time. Only one decode window and one
 * output chunk are live at once, so a 30-minute narration never materializes as
 * a single `AudioBuffer`. The caller feeds each chunk to `AudioSampleSource`
 * and awaits the encoder's backpressure before asking for the next one.
 */
export async function* renderMixdownChunks(
  project: Project,
  settings: MixdownSettings,
  load: MixdownLoader,
): AsyncGenerator<AudioChunk> {
  const range = normalizeAudioRange(project, settings.range);
  const sampleRate = Math.round(clamp(settings.sampleRate ?? 48_000, 8_000, 192_000));
  const channels = Math.round(clamp(settings.channels ?? 2, 1, 8));
  const duration = range.end - range.start;
  const totalFrames = audioFrameCount(duration, sampleRate);
  if (totalFrames === 0) return;

  const allPlacements = collectAudioPlacements(project, range);
  const placements = settings.hasAudio
    ? allPlacements.filter((placement) => settings.hasAudio?.(placement.assetId))
    : allPlacements;
  if (placements.length === 0) return;

  const chunkFrames = Math.min(
    totalFrames,
    normalizeChunkFrames((settings.chunkSeconds ?? 0.5) * sampleRate, sampleRate),
  );
  const decodeFrames = Math.max(
    chunkFrames,
    normalizeChunkFrames((settings.decodeSeconds ?? 8) * sampleRate, sampleRate),
  );
  const masterGain = settings.masterVolume ?? 1;
  const warnings = new Set<string>();
  let outputIndex = 0;

  for (let windowStart = 0; windowStart < totalFrames; windowStart += decodeFrames) {
    if (settings.signal?.aborted) throw new DOMException('Audio mixdown cancelled', 'AbortError');
    const windowEnd = Math.min(totalFrames, windowStart + decodeFrames);
    const timelineStart = range.start + windowStart / sampleRate;
    const timelineEnd = range.start + windowEnd / sampleRate;
    const sources = new Map<string, PcmWindow>();

    for (const placement of placements) {
      if (placement.end <= timelineStart || placement.start >= timelineEnd) continue;
      const span = placementSourceRange(placement, timelineStart, timelineEnd);
      if (!span) continue;
      try {
        const decoded = await load(placement.assetId, span.start, span.end, {
          signal: settings.signal,
        });
        if (!decoded || decoded.numberOfChannels < 1) continue;
        const pcmChannels = readChannels(decoded, channels);
        const first = pcmChannels[0];
        if (!first || first.length === 0) continue;
        sources.set(placement.clipId, {
          channels: pcmChannels,
          sampleRate: decoded.sampleRate,
          start: Math.floor(span.start * decoded.sampleRate) / decoded.sampleRate,
        });
      } catch (error) {
        if (settings.signal?.aborted) {
          throw new DOMException('Audio mixdown cancelled', 'AbortError');
        }
        warn(settings, warnings, describeAudioError(placement, error));
      }
    }

    for (let chunkStart = windowStart; chunkStart < windowEnd; chunkStart += chunkFrames) {
      if (settings.signal?.aborted) throw new DOMException('Audio mixdown cancelled', 'AbortError');
      const frames = Math.min(chunkFrames, totalFrames - chunkStart);
      if (frames <= 0) break;
      const out: Float32Array[] = [];
      for (let channel = 0; channel < channels; channel += 1) out.push(new Float32Array(frames));

      for (const placement of placements) {
        const source = sources.get(placement.clipId);
        if (!source) continue;
        mixAudioWindow(out, {
          outStartFrame: chunkStart,
          sampleRate,
          timelineStart: range.start,
          placement,
          source,
          masterGain,
        });
      }

      yield {
        index: outputIndex,
        startFrame: chunkStart,
        endFrame: chunkStart + frames,
        frames,
        timestamp: chunkStart / sampleRate,
        duration: frames / sampleRate,
        sampleRate,
        channels: out,
      };
      outputIndex += 1;
    }
  }
}

function describeAudioError(placement: AudioPlacement, error: unknown): string {
  const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
  return `Could not mix audio from "${placement.clipName}".${detail}`.replace('..', '.');
}
