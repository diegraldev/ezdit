/** Whisper expects 16 kHz mono audio, the same rate the VAD and caption timings use. */
export const WHISPER_SAMPLE_RATE = 16_000;

/**
 * Linear-interpolation resampler. Good enough for speech recognition and cheap
 * enough to run on long recordings without pulling in an audio worklet.
 */
export function resampleTo16k(audio: Float32Array, sampleRate: number): Float32Array {
  return resampleLinear(audio, sampleRate, WHISPER_SAMPLE_RATE);
}

export function resampleLinear(
  audio: Float32Array,
  sampleRate: number,
  targetRate: number,
): Float32Array {
  if (sampleRate <= 0 || targetRate <= 0 || audio.length === 0) return new Float32Array(0);
  if (sampleRate === targetRate) return new Float32Array(audio);

  const ratio = sampleRate / targetRate;
  const length = Math.max(1, Math.floor(audio.length / ratio));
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

export interface AudioChunk {
  /** First sample in the source buffer. */
  offset: number;
  /** Chunk boundaries in seconds on the source timeline. */
  start: number;
  end: number;
  audio: Float32Array;
}

export interface ChunkPlan {
  start: number;
  end: number;
  offset: number;
  length: number;
}

export interface ChunkOptions {
  /** Chunk length in seconds. Whisper's window is 30 s. */
  chunkSeconds?: number;
  /** Overlap between consecutive chunks so words are not cut at the seam. */
  overlapSeconds?: number;
}

export function planChunks(
  totalSamples: number,
  sampleRate: number,
  options: ChunkOptions = {},
): ChunkPlan[] {
  if (totalSamples <= 0 || sampleRate <= 0) return [];
  const chunkSeconds = Math.max(5, options.chunkSeconds ?? 30);
  const overlapSeconds = Math.max(0, Math.min(chunkSeconds / 2, options.overlapSeconds ?? 2));
  const chunkSamples = Math.round(chunkSeconds * sampleRate);
  const stepSamples = Math.max(1, Math.round((chunkSeconds - overlapSeconds) * sampleRate));

  const plans: ChunkPlan[] = [];
  for (let offset = 0; offset < totalSamples; offset += stepSamples) {
    const end = Math.min(totalSamples, offset + chunkSamples);
    plans.push({
      offset,
      length: end - offset,
      start: offset / sampleRate,
      end: end / sampleRate,
    });
    if (end >= totalSamples) break;
  }
  return plans;
}

export function chunkAudio(audio: Float32Array, sampleRate: number, options?: ChunkOptions) {
  return planChunks(audio.length, sampleRate, options).map<AudioChunk>((plan) => ({
    offset: plan.offset,
    start: plan.start,
    end: plan.end,
    audio: audio.subarray(plan.offset, plan.offset + plan.length),
  }));
}

/** Peak-normalise quiet recordings before VAD/transcription. Returns a copy. */
export function normalizeAudio(audio: Float32Array, target = 0.85): Float32Array {
  let peak = 0;
  for (const sample of audio) peak = Math.max(peak, Math.abs(sample));
  if (peak === 0 || peak >= target) return new Float32Array(audio);
  const gain = target / peak;
  const output = new Float32Array(audio.length);
  for (let index = 0; index < audio.length; index += 1) {
    output[index] = (audio[index] ?? 0) * gain;
  }
  return output;
}
