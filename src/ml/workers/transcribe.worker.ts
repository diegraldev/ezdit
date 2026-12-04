import type { CaptionWord } from '@/state/schema';
import { chunkAudio, resampleTo16k, WHISPER_SAMPLE_RATE } from '../audio';
import type { TranscribeWorkerRequest, TranscribeWorkerResponse } from '../messages';
import { describeModelError } from '../models';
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

type WorkerOptions = Extract<TranscribeWorkerRequest, { type: 'transcribe' }>['options'];

interface PipelineAttempt {
  device?: 'webgpu' | 'wasm';
  dtype: 'q8' | Record<string, 'fp16' | 'q4' | 'q8'>;
  label: string;
}

async function hasWebGpu(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    return Boolean(await navigator.gpu.requestAdapter());
  } catch {
    return false;
  }
}

/**
 * The WebGPU attempt uses fp16 encoder + q4 decoder; the WASM attempt uses the
 * q8 pair. Probing first avoids downloading the 165 MB GPU weights on machines
 * that can only run WASM.
 */
async function pipelineAttempts(device: WorkerOptions['device']): Promise<PipelineAttempt[]> {
  const webgpu: PipelineAttempt = {
    device: 'webgpu',
    dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' },
    label: 'WebGPU',
  };
  const wasm: PipelineAttempt = { device: 'wasm', dtype: 'q8', label: 'WASM' };

  if (device === 'wasm') return [wasm];
  if (device === 'webgpu') return [webgpu, wasm];
  return (await hasWebGpu()) ? [webgpu, wasm] : [wasm];
}

async function loadPipeline(
  options: WorkerOptions,
  attempt: PipelineAttempt,
): Promise<AsrPipeline> {
  const { pipeline, env } = await import('@huggingface/transformers');
  env.allowRemoteModels = options.allowRemoteModels;
  env.allowLocalModels = !options.allowRemoteModels;
  env.localModelPath = options.localModelPath;
  // transformers.js keys its Cache Storage entries by the exact remote URL, so
  // weights installed by `downloadModel` are found without a network request.
  env.useBrowserCache = true;

  let lastReported = -1;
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
          message: progress.file
            ? `Loading ${progress.file} (${attempt.label})`
            : `Loading Whisper (${attempt.label})`,
        });
      },
    });
    return asr as unknown as AsrPipeline;
  } catch (error) {
    throw new Error(`${attempt.label}: ${describeModelError(error)}`);
  }
}

function firstResult(output: AsrOutput | AsrOutput[]): AsrOutput {
  return Array.isArray(output) ? (output[0] ?? {}) : output;
}

async function runChunks(
  asr: AsrPipeline,
  chunks: ReturnType<typeof chunkAudio>,
  language: string | null,
  attemptIndex: number,
  attemptCount: number,
): Promise<Transcript> {
  const words: CaptionWord[] = [];
  for (const [index, chunk] of chunks.entries()) {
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

    // A load failure on a later attempt does not need to re-run the earlier
    // chunks; progress is reported per attempt so the retry reads correctly.
    const base = LOAD_SHARE + (1 - LOAD_SHARE) * (index / chunks.length);
    report({
      phase: 'transcribing',
      progress: Math.min(1, base + (1 - LOAD_SHARE) / chunks.length / Math.max(1, attemptCount)),
      message: `Transcribing ${Math.round(chunk.start)}s – ${Math.round(chunk.end)}s${
        attemptIndex > 0 ? ' (WASM)' : ''
      }`,
    });
  }

  return {
    text: wordsToText(words),
    words,
    language,
    model: '',
    duration: 0,
  };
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

  const chunks = chunkAudio(audio, WHISPER_SAMPLE_RATE, {
    chunkSeconds: CHUNK_SECONDS,
    overlapSeconds: OVERLAP_SECONDS,
  });
  const language = message.options.language;
  const attempts = await pipelineAttempts(message.options.device);
  let lastError: unknown = null;

  for (const [index, attempt] of attempts.entries()) {
    if (cancelled) throw new CancelledError();
    try {
      const asr = await loadPipeline(message.options, attempt);
      const transcript = await runChunks(asr, chunks, language, index, attempts.length);
      return {
        ...transcript,
        model: message.options.model,
        duration: audio.length / WHISPER_SAMPLE_RATE,
      };
    } catch (error) {
      if (cancelled || error instanceof CancelledError) throw new CancelledError();
      lastError = error;
      if (index < attempts.length - 1) {
        report({
          phase: 'loading',
          progress: 0,
          message: `${attempt.label} unavailable, falling back to ${attempts[index + 1]?.label ?? 'WASM'}`,
        });
      }
    }
  }

  throw lastError ?? new Error('Whisper could not be initialised.');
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
        'Whisper could not transcribe this audio. Check your connection and free browser storage, then try again.',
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
