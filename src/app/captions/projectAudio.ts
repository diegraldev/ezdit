import { type MixdownLoader, renderMixdownChunks } from '@/engine/audio/chunks';
import { collectAudioPlacements } from '@/engine/audio/envelope';
import { audioFrameCount } from '@/engine/audio/mix';
import type { Project } from '@/state/schema';

/** Whisper expects 16 kHz mono; the mixdown resamples on the fly. */
export const TRANSCRIBE_SAMPLE_RATE = 16_000;

export type ProjectAudioErrorCode = 'empty' | 'silent' | 'cancelled';

export class ProjectAudioError extends Error {
  readonly code: ProjectAudioErrorCode;

  constructor(code: ProjectAudioErrorCode, message: string) {
    super(message);
    this.name = 'ProjectAudioError';
    this.code = code;
  }
}

export interface ProjectAudioSummary {
  /** Audible clips that carry a media asset. */
  clips: number;
  /** Timeline seconds covered by the mix. */
  start: number;
  end: number;
  duration: number;
}

/**
 * Describe the audible part of the timeline before a transcription run. A
 * blank or demo project has no media assets, so the dialog can explain that
 * before downloading a model.
 */
export function summarizeProjectAudio(project: Project): ProjectAudioSummary | null {
  const placements = collectAudioPlacements(project);
  if (placements.length === 0) return null;
  let start = Number.POSITIVE_INFINITY;
  let end = 0;
  for (const placement of placements) {
    start = Math.min(start, placement.start);
    end = Math.max(end, placement.end);
  }
  if (!Number.isFinite(start) || end <= start) return null;
  return { clips: placements.length, start, end, duration: end - start };
}

export interface MixProjectAudioOptions {
  load: MixdownLoader;
  signal?: AbortSignal;
  /** Receives a 0..1 ratio while the audible range is decoded and mixed. */
  onProgress?: (ratio: number) => void;
  onWarning?: (message: string) => void;
}

export interface MixedProjectAudio {
  samples: Float32Array;
  sampleRate: number;
  /** Timeline time of the first sample, added back to Whisper timestamps. */
  offset: number;
  duration: number;
  warnings: string[];
}

function abortError(): DOMException {
  return new DOMException('Caption generation cancelled.', 'AbortError');
}

/**
 * Mix every audible clip into one mono 16 kHz buffer for speech recognition.
 * Only the span between the first and last audible clip is decoded, so a long
 * tail of static frames never reaches the model.
 */
export async function mixProjectAudio(
  project: Project,
  options: MixProjectAudioOptions,
): Promise<MixedProjectAudio> {
  const summary = summarizeProjectAudio(project);
  if (!summary) {
    throw new ProjectAudioError(
      'empty',
      'This timeline has no audible audio. Import a recording with a microphone or add a voiceover, and check that the audio track is not muted.',
    );
  }

  const frames = audioFrameCount(summary.duration, TRANSCRIBE_SAMPLE_RATE);
  const samples = new Float32Array(frames);
  const warnings: string[] = [];
  let written = 0;
  let peak = 0;

  for await (const chunk of renderMixdownChunks(
    project,
    {
      range: { start: summary.start, end: summary.end },
      sampleRate: TRANSCRIBE_SAMPLE_RATE,
      channels: 1,
      chunkSeconds: 10,
      decodeSeconds: 20,
      ...(options.signal ? { signal: options.signal } : {}),
      onWarning: (message) => {
        warnings.push(message);
        options.onWarning?.(message);
      },
    },
    options.load,
  )) {
    if (options.signal?.aborted) throw abortError();
    const channel = chunk.channels[0];
    if (!channel) continue;
    const remaining = frames - written;
    const count = Math.max(0, Math.min(channel.length, remaining));
    if (count > 0) {
      samples.set(channel.subarray(0, count), written);
      for (let index = 0; index < count; index += 1) {
        const value = Math.abs(channel[index] ?? 0);
        if (value > peak) peak = value;
      }
      written += count;
    }
    options.onProgress?.(Math.min(1, written / frames));
  }

  if (options.signal?.aborted) throw abortError();
  if (written === 0) {
    throw new ProjectAudioError(
      'silent',
      'No usable audio was found in this timeline. Check that the audio track is not muted and try again.',
    );
  }
  if (peak < 1e-4) {
    throw new ProjectAudioError(
      'silent',
      'The timeline audio is silent. Import a take with a microphone or system audio, then try again.',
    );
  }

  return {
    samples: samples.subarray(0, written),
    sampleRate: TRANSCRIBE_SAMPLE_RATE,
    offset: summary.start,
    duration: written / TRANSCRIBE_SAMPLE_RATE,
    warnings,
  };
}
