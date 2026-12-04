import { publicAsset } from '@/app/assetUrl';
import type { Caption } from '@/state/schema';
import { type CaptionLayoutOptions, layoutCaptions } from './captionLayout';
import type { TranscribeWorkerRequest, TranscribeWorkerResponse } from './messages';
import type { TranscribeOptions, Transcript } from './types';

export const DEFAULT_WHISPER_MODEL = 'onnx-community/whisper-base_timestamped';
export const DEFAULT_LOCAL_MODEL_PATH = publicAsset('models/transformers/');

/** Common Whisper language codes. Any ISO code the model supports is accepted. */
export const WHISPER_LANGUAGES: ReadonlyArray<{ code: string; name: string }> = [
  { code: 'en', name: 'English' },
  { code: 'es', name: 'Spanish' },
  { code: 'fr', name: 'French' },
  { code: 'de', name: 'German' },
  { code: 'it', name: 'Italian' },
  { code: 'pt', name: 'Portuguese' },
  { code: 'nl', name: 'Dutch' },
  { code: 'pl', name: 'Polish' },
  { code: 'ru', name: 'Russian' },
  { code: 'uk', name: 'Ukrainian' },
  { code: 'tr', name: 'Turkish' },
  { code: 'ar', name: 'Arabic' },
  { code: 'he', name: 'Hebrew' },
  { code: 'hi', name: 'Hindi' },
  { code: 'bn', name: 'Bengali' },
  { code: 'ta', name: 'Tamil' },
  { code: 'ja', name: 'Japanese' },
  { code: 'ko', name: 'Korean' },
  { code: 'zh', name: 'Chinese' },
  { code: 'vi', name: 'Vietnamese' },
  { code: 'th', name: 'Thai' },
  { code: 'id', name: 'Indonesian' },
  { code: 'ms', name: 'Malay' },
  { code: 'sv', name: 'Swedish' },
  { code: 'no', name: 'Norwegian' },
  { code: 'da', name: 'Danish' },
  { code: 'fi', name: 'Finnish' },
  { code: 'cs', name: 'Czech' },
  { code: 'el', name: 'Greek' },
  { code: 'ro', name: 'Romanian' },
];

function abortError(): DOMException {
  return new DOMException('Transcription cancelled.', 'AbortError');
}

function normalizeLanguage(language: TranscribeOptions['language']): string | null {
  if (!language || language === 'auto') return null;
  return language;
}

/**
 * Transcribe audio with Whisper in a worker. Word timestamps come from the
 * timestamped checkpoint, long audio is chunked with overlap, and WebGPU falls
 * back to WASM automatically.
 *
 * The audio is copied before it is transferred, so the caller keeps its buffer.
 */
export async function transcribeAudio(
  audio: Float32Array,
  sampleRate: number,
  options: TranscribeOptions = {},
): Promise<Transcript> {
  if (options.signal?.aborted) throw abortError();
  if (audio.length === 0) throw new Error('There is no audio to transcribe.');
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) {
    throw new Error('The audio sample rate is invalid.');
  }

  const workerModule = await import('./workers/transcribe.worker?worker');
  const worker = new workerModule.default();
  if (options.signal?.aborted) {
    worker.terminate();
    throw abortError();
  }
  const samples = new Float32Array(audio);

  return await new Promise<Transcript>((resolve, reject) => {
    let settled = false;

    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      options.signal?.removeEventListener('abort', onAbort);
      worker.terminate();
      fn();
    };

    const onAbort = () => {
      const message: TranscribeWorkerRequest = { type: 'cancel' };
      try {
        worker.postMessage(message);
      } catch {
        // Worker already gone.
      }
      finish(() => reject(abortError()));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    worker.onmessage = (event: MessageEvent<TranscribeWorkerResponse>) => {
      const message = event.data;
      switch (message.type) {
        case 'progress': {
          try {
            options.onProgress?.(message.progress);
          } catch {
            // A broken progress listener must not stop transcription.
          }
          return;
        }
        case 'result': {
          finish(() => resolve(message.transcript));
          return;
        }
        case 'error': {
          const error = new Error(message.message);
          if (message.code === 'aborted') error.name = 'AbortError';
          finish(() => reject(error));
          return;
        }
      }
    };

    worker.onerror = (event) => {
      finish(() =>
        reject(
          new Error(
            event.message || 'The transcription worker crashed. Reload the page and try again.',
          ),
        ),
      );
    };

    const request: TranscribeWorkerRequest = {
      type: 'transcribe',
      audio: samples,
      sampleRate,
      options: {
        model: options.model ?? DEFAULT_WHISPER_MODEL,
        language: normalizeLanguage(options.language),
        device: options.device ?? 'auto',
        allowRemoteModels: options.allowRemoteModels ?? true,
        localModelPath: options.localModelPath ?? DEFAULT_LOCAL_MODEL_PATH,
      },
    };
    worker.postMessage(request, [samples.buffer]);
  });
}

/** Convenience for the caption track: transcribe and lay the words out. */
export async function transcribeToCaptions(
  audio: Float32Array,
  sampleRate: number,
  options: TranscribeOptions & { layout?: CaptionLayoutOptions } = {},
): Promise<Caption[]> {
  const transcript = await transcribeAudio(audio, sampleRate, options);
  return layoutCaptions(transcript.words, options.layout);
}
