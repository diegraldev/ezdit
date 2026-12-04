import { type AudioPlacement, clipGainAt } from './envelope';

/** Decoded PCM window. `start` is the exact source time of frame 0. */
export interface PcmWindow {
  channels: readonly Float32Array[];
  sampleRate: number;
  start: number;
}

/** One bounded slice of the mixdown that can be handed to the encoder. */
export interface AudioWindow {
  index: number;
  startFrame: number;
  /** Exclusive end frame. */
  endFrame: number;
  frames: number;
  /** Output timestamp in seconds, relative to the export range. */
  timestamp: number;
  duration: number;
}

/** Split a total frame count into encoder-friendly chunks. */
export function planAudioWindows(
  totalFrames: number,
  sampleRate: number,
  chunkFrames: number,
): AudioWindow[] {
  const frames = Math.max(0, Math.floor(totalFrames));
  const size = Math.max(1, Math.floor(chunkFrames));
  const rate = Number.isFinite(sampleRate) && sampleRate > 0 ? sampleRate : 48_000;
  const windows: AudioWindow[] = [];
  let index = 0;
  for (let startFrame = 0; startFrame < frames; startFrame += size) {
    const endFrame = Math.min(frames, startFrame + size);
    windows.push({
      index,
      startFrame,
      endFrame,
      frames: endFrame - startFrame,
      timestamp: startFrame / rate,
      duration: (endFrame - startFrame) / rate,
    });
    index += 1;
  }
  return windows;
}

export interface MixWindowOptions {
  /** First output frame represented by `out[0]`. */
  outStartFrame: number;
  /** Output sample rate. */
  sampleRate: number;
  /** Timeline time that maps to output frame 0 (the export range start). */
  timelineStart: number;
  placement: AudioPlacement;
  source: PcmWindow;
  /** Applied on top of the placement volume (project master). Defaults to 1. */
  masterGain?: number;
}

/**
 * Add one placement into a planar output window, resampling linearly when the
 * decoded rate differs from the encoder rate. The destination is expected to
 * be zeroed by the caller, and only the frames covered by the placement are
 * touched, so a mixdown can accumulate several placements with no scratch
 * buffer and no per-window allocation beyond the output itself.
 */
export function mixAudioWindow(out: Float32Array[], options: MixWindowOptions): void {
  const { placement, source } = options;
  const outFrames = out[0]?.length ?? 0;
  if (outFrames === 0) return;
  const sourceChannels = source.channels;
  const sourceFrames = sourceChannels[0]?.length ?? 0;
  const sourceRate = source.sampleRate;
  if (sourceFrames === 0 || !(sourceRate > 0) || !(options.sampleRate > 0)) return;

  const master = options.masterGain ?? 1;
  if (!(master > 0)) return;

  const destChannels = out.length;
  const destinationStart = Math.max(0, Math.floor(options.outStartFrame));
  const timelineStart = options.timelineStart;

  for (let frame = 0; frame < outFrames; frame += 1) {
    const outputFrame = destinationStart + frame;
    const t = timelineStart + outputFrame / options.sampleRate;
    if (t < placement.start || t >= placement.end) continue;
    const gain = clipGainAt(placement, t) * master;
    if (!(gain > 0)) continue;

    const sourceTime = placement.sourceIn + (t - placement.start);
    const position = (sourceTime - source.start) * sourceRate;
    if (!(position >= 0) || position >= sourceFrames) continue;

    const index0 = Math.floor(position);
    const index1 = Math.min(index0 + 1, sourceFrames - 1);
    const fraction = position - index0;
    const first = sourceChannels[0];
    if (!first) continue;
    const hasNext = index1 !== index0;

    for (let channel = 0; channel < destChannels; channel += 1) {
      const sourceChannel = sourceChannels[Math.min(channel, sourceChannels.length - 1)];
      const destination = out[channel];
      if (!sourceChannel || !destination) continue;
      const a = sourceChannel[index0] ?? 0;
      const b = hasNext ? (sourceChannel[index1] ?? a) : a;
      destination[frame] = (destination[frame] ?? 0) + (a + (b - a) * fraction) * gain;
    }
  }
}

/**
 * Number of output frames for a time range. Ceil keeps the tail sample of a
 * 0.73 s range rather than dropping it to the previous frame boundary.
 */
export function audioFrameCount(duration: number, sampleRate: number): number {
  if (!(duration > 0) || !(sampleRate > 0)) return 0;
  return Math.max(1, Math.ceil(duration * sampleRate - 1e-9));
}

/** Frames a decoder must return for a source window, aligned to its own rate. */
export function sourceWindowFrames(start: number, end: number, sampleRate: number): number {
  if (!(end > start) || !(sampleRate > 0)) return 0;
  const first = Math.floor(start * sampleRate);
  const last = Math.ceil(end * sampleRate);
  return Math.max(0, last - first);
}

/** Clamp a chunk size to something an encoder can consume without huge spikes. */
export function normalizeChunkFrames(frames: number, sampleRate: number): number {
  const fallback = Math.round(sampleRate * 0.5);
  if (!Number.isFinite(frames) || frames <= 0) return Math.max(128, fallback);
  return Math.max(128, Math.floor(frames));
}
