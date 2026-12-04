const MODEL = 'onnx-community/whisper-base';
const TARGET_SAMPLE_RATE = 16_000;

export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
}

export interface Transcript {
  text: string;
  words: TranscriptWord[];
  model: string;
}

interface AsrChunk {
  text: string;
  timestamp?: [number, number | null];
}

interface AsrOutput {
  text: string;
  chunks?: AsrChunk[];
}

type AsrPipeline = (audio: Float32Array) => Promise<AsrOutput>;

/** Linear resample so any recording can feed Whisper's fixed 16 kHz input. */
export function resampleTo16k(audio: Float32Array, sampleRate: number): Float32Array {
  if (sampleRate === TARGET_SAMPLE_RATE) return audio;
  if (sampleRate <= 0 || audio.length === 0) return new Float32Array();

  const ratio = sampleRate / TARGET_SAMPLE_RATE;
  const length = Math.floor(audio.length / ratio);
  const output = new Float32Array(length);
  for (let index = 0; index < length; index += 1) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, audio.length - 1);
    const fraction = position - left;
    output[index] = (audio[left] ?? 0) * (1 - fraction) + (audio[right] ?? 0) * fraction;
  }
  return output;
}

/**
 * Whisper via transformers.js, running in the worker-free WebGPU backend when
 * available and falling back to WASM. Word timestamps drive editable captions.
 */
export async function transcribeAudio(
  audio: Float32Array,
  sampleRate: number,
  onProgress?: (progress: number) => void,
): Promise<Transcript> {
  const { pipeline } = await import('@huggingface/transformers');
  const resampled = resampleTo16k(audio, sampleRate);

  let asr: AsrPipeline;
  try {
    asr = (await pipeline('automatic-speech-recognition', MODEL, {
      device: 'webgpu',
      dtype: 'q4',
    })) as unknown as AsrPipeline;
  } catch {
    asr = (await pipeline('automatic-speech-recognition', MODEL, {
      dtype: 'q8',
    })) as unknown as AsrPipeline;
  }

  onProgress?.(0.1);
  const result = await asr(resampled);
  onProgress?.(1);

  const words: TranscriptWord[] = [];
  for (const chunk of result.chunks ?? []) {
    const [start, end] = chunk.timestamp ?? [0, null];
    const text = chunk.text.trim();
    if (!text) continue;
    words.push({ text, start, end: end ?? start + 0.4 });
  }

  return { text: result.text.trim(), words, model: MODEL };
}
