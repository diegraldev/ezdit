import { type CaptionLayoutOptions, layoutCaptions } from '@/ml/captionLayout';
import { transcribeAudio } from '@/ml/transcribe';
import type { Transcript, TranscriptProgress } from '@/ml/types';
import type { Caption, CaptionWord, Project } from '@/state/schema';
import {
  type MixProjectAudioOptions,
  mixProjectAudio,
  type ProjectAudioSummary,
  summarizeProjectAudio,
} from './projectAudio';

export type CaptionProgressPhase = 'mixing' | 'loading' | 'transcribing';

export interface CaptionProgress {
  phase: CaptionProgressPhase;
  /** Overall progress, 0..1, including the mixdown before the model runs. */
  ratio: number;
  message?: string;
}

export interface GenerateCaptionsOptions {
  load: MixProjectAudioOptions['load'];
  /** ISO code, or `auto` to let Whisper detect the language. */
  language?: string | 'auto';
  signal?: AbortSignal;
  onProgress?: (progress: CaptionProgress) => void;
  onWarning?: (message: string) => void;
  layout?: CaptionLayoutOptions;
}

export interface GeneratedCaptions {
  captions: Caption[];
  transcript: Transcript;
  /** Timeline time of the first transcribed sample. */
  offset: number;
  duration: number;
  warnings: string[];
}

/**
 * Shift Whisper's clip-relative word timings onto the timeline. Words that
 * start past the end of the transcribed audio are hallucinated padding from
 * Whisper's 30-second window; drop them instead of parking captions after the
 * last sound.
 */
export function captionsFromWords(
  words: CaptionWord[],
  offset: number,
  layout: CaptionLayoutOptions = {},
  duration = Number.POSITIVE_INFINITY,
): Caption[] {
  const shift = Number.isFinite(offset) && offset > 0 ? offset : 0;
  const limit = shift + (Number.isFinite(duration) && duration > 0 ? duration : Infinity);
  const shifted: CaptionWord[] = [];
  for (const word of words) {
    if (
      !Number.isFinite(word.start) ||
      !Number.isFinite(word.end) ||
      word.end <= word.start ||
      word.text.trim().length === 0
    ) {
      continue;
    }
    const start = word.start + shift;
    if (start >= limit) continue;
    const end = Math.min(word.end + shift, limit);
    if (end <= start) continue;
    shifted.push({ text: word.text, start, end });
  }
  return layoutCaptions(shifted, layout)
    .map((caption) => ({ ...caption, end: Math.min(caption.end, limit) }))
    .filter((caption) => caption.end > caption.start);
}

function messageFor(progress: TranscriptProgress): string {
  if (progress.message) return progress.message;
  return progress.phase === 'loading' ? 'Loading Whisper' : 'Transcribing speech';
}

/**
 * The whole on-device caption pipeline: mix the timeline to 16 kHz mono, run
 * Whisper in its worker and return schema captions with timeline timings.
 */
export async function generateCaptions(
  project: Project,
  options: GenerateCaptionsOptions,
): Promise<GeneratedCaptions> {
  const audio = await mixProjectAudio(project, {
    load: options.load,
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.onWarning ? { onWarning: options.onWarning } : {}),
    onProgress: (ratio) =>
      options.onProgress?.({
        phase: 'mixing',
        // The mixdown is short compared with model loading and inference.
        ratio: Math.min(0.08, Math.max(0, ratio) * 0.08),
        message: 'Mixing timeline audio',
      }),
  });

  const transcript = await transcribeAudio(audio.samples, audio.sampleRate, {
    language: options.language ?? 'auto',
    ...(options.signal ? { signal: options.signal } : {}),
    onProgress: (progress) =>
      options.onProgress?.({
        phase: progress.phase,
        ratio: Math.min(1, 0.08 + Math.max(0, Math.min(1, progress.progress)) * 0.92),
        message: messageFor(progress),
      }),
  });

  const captions = captionsFromWords(
    transcript.words,
    audio.offset,
    options.layout,
    audio.duration,
  );
  return {
    captions,
    transcript,
    offset: audio.offset,
    duration: audio.duration,
    warnings: audio.warnings,
  };
}

export { type ProjectAudioSummary, summarizeProjectAudio };
