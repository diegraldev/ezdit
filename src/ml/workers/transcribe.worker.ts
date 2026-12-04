import type { CaptionWord } from '@/state/schema';
import { chunkAudio, resampleTo16k, WHISPER_SAMPLE_RATE } from '../audio';
import type { TranscribeWorkerRequest, TranscribeWorkerResponse } from '../messages';
import { mergeOverlapWords, normalizeWordChunks, wordsToText } from '../transcript';
import type { Transcript, TranscriptProgress } from '../types';
import { errorMessage, workerScope } from '../workerScope';

const scope = workerScope();

const CHUNK_SECONDS = 30;
const OVERLAP_SECONDS = 2;
const LOAD_SHARE = 0.2;

interface AsrChunk {
  text: string;
  timestamp?: [number | null, number | null] | null;
}

interface AsrOutput {
  text?: string;
  chunks?: AsrChunk[];
}

type AsrPipeline = (
  audio: Float32Array,
  options?: Record<string, unknown>,
) => Promise<AsrOutput | AsrOutput[]>;

interface ProgressLike {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

let cancelled = false;

class CancelledError extends Error {
  constructor() {
    super('Transcription cancelled.');
    this.name = 'CancelledError';
  }
}

function report(progress: TranscriptProgress): void {
  const message: TranscribeWorkerResponse = { type: 'progress', progress };
  scope.postMessage(message);
}

function asProgress(value: unknown): ProgressLike {
  if (typeof value !== 'object' || value === null) return {};
  return value as ProgressLike;
}

interface PipelineAttempt {
  device?: 'webgpu';
  dtype: 'q8' | Record<string, 'fp16' | 'q4' | 'q8'>;
}

function pipelineAttempts(device: 'auto' | 'webgpu' | 'wasm'): PipelineAttempt[] {
  if (device === 'wasm') return [{ dtype: 'q8' }];
  if (device === 'webgpu') {
    return [{ device: 'webgpu', dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' } }];
  }
  return [
    { device: 'webgpu', dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' } },
    { dtype: 'q8' },
  ];
}

async function loadPipeline(
  options: Extract<TranscribeWorkerRequest, { type: 'transcribe' }>['options'],
): Promise<AsrPipeline> {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.allowRemoteModels = options.allowRemoteModels;
  env.allowLocalModels = !options.allowRemoteModels;
  env.localModelPath = options.localModelPath;

  let lastError: unknown = null;
  let lastReported = -1;

  for (const attempt of pipelineAttempts(options.device)) {
    if (cancelled) throw new CancelledError();
    try {
      const asr = await pipeline('automatic-speech-recognition', options.model, {
        ...(attempt.device ? { device: attempt.device } : {}),
        dtype: attempt.dtype,
        progress_callback: (info: unknown) => {
          const progress = asProgress(info);
          if (progress.status !== 'progress' || typeof progress.total !== 'number') return;
          const fraction = progress.total > 0 ? (progress.loaded ?? 0) / progress.total : 0;
          const overall = Math.min(LOAD_SHARE, fraction * LOAD_SHARE);
          if (overall - lastReported < 0.01) return;
          lastReported = overall;
          report({
            phase: 'loading',
            progress: overall,
            message: progress.file ? `Loading ${progress.file}` : 'Loading Whisper',
          });
        },
      });
      return asr as unknown as AsrPipeline;
    } catch (error) {
      lastError = error;
      if (cancelled) throw new CancelledError();
    }
  }

  throw lastError ?? new Error('Whisper could not be initialised.');
}

function firstResult(output: AsrOutput | AsrOutput[]): AsrOutput {
  return Array.isArray(output) ? (output[0] ?? {}) : output;
}

async function transcribe(
  message: Extract<TranscribeWorkerRequest, { type: 'transcribe' }>,
): Promise<Transcript> {
  cancelled = false;
  report({ phase: 'loading', progress: 0, message: 'Preparing audio' });

  const audio = resampleTo16k(message.audio, message.sampleRate);
  if (audio.length === 0) {
    throw new Error('The selected audio clip is empty or could not be decoded.');
  }

  const asr = await loadPipeline(message.options);
  if (cancelled) throw new CancelledError();

  const chunks = chunkAudio(audio, WHISPER_SAMPLE_RATE, {
    chunkSeconds: CHUNK_SECONDS,
    overlapSeconds: OVERLAP_SECONDS,
  });
  const language = message.options.language;
  const words: CaptionWord[] = [];
  let done = 0;

  for (const chunk of chunks) {
    if (cancelled) throw new CancelledError();
    const output = firstResult(
      await asr(chunk.audio, {
        return_timestamps: 'word',
        ...(language ? { language } : {}),
        task: 'transcribe',
      }),
    );
    if (cancelled) throw new CancelledError();

    const incoming = normalizeWordChunks(output.chunks ?? [], chunk.start);
    const merged = mergeOverlapWords(words, incoming, chunk.start, chunk.start + OVERLAP_SECONDS);
    words.push(...merged);

    done += 1;
    report({
      phase: 'transcribing',
      progress: LOAD_SHARE + (1 - LOAD_SHARE) * (done / chunks.length),
      message: `Transcribing ${Math.round(chunk.start)}s – ${Math.round(chunk.end)}s`,
    });
  }

  return {
    text: wordsToText(words),
    words,
    language,
    model: message.options.model,
    duration: audio.length / WHISPER_SAMPLE_RATE,
  };
}

async function handle(message: TranscribeWorkerRequest): Promise<void> {
  if (message.type === 'cancel') {
    cancelled = true;
    return;
  }

  try {
    const transcript = await transcribe(message);
    const response: TranscribeWorkerResponse = { type: 'result', transcript };
    scope.postMessage(response);
  } catch (error) {
    if (error instanceof CancelledError) {
      const response: TranscribeWorkerResponse = {
        type: 'error',
        code: 'aborted',
        message: 'Transcription cancelled.',
      };
      scope.postMessage(response);
      return;
    }
    const response: TranscribeWorkerResponse = {
      type: 'error',
      code: 'model',
      message: errorMessage(
        error,
        'Whisper could not transcribe this audio. Download the model in Settings → Models or check your connection.',
      ),
    };
    scope.postMessage(response);
  }
}

scope.addEventListener('message', (event) => {
  const message = event.data as TranscribeWorkerRequest;
  if (!message || typeof message !== 'object' || !('type' in message)) return;
  void handle(message);
});
