import type { VadOptions } from './types';

export type SpeechRange = [start: number, end: number];

const DEFAULTS = {
  frameMs: 20,
  hopMs: 10,
  absoluteFloor: 0.004,
  thresholdFactor: 3,
  hangoverMs: 220,
  minSpeechMs: 200,
  minGapMs: 300,
  paddingMs: 80,
  maxZcr: 0.45,
} satisfies Required<VadOptions>;

interface FrameStats {
  time: number;
  rms: number;
  zcr: number;
}

function frameStats(audio: Float32Array, sampleRate: number, frameMs: number, hopMs: number) {
  const frameLength = Math.max(1, Math.round((frameMs / 1000) * sampleRate));
  const hopLength = Math.max(1, Math.round((hopMs / 1000) * sampleRate));
  const frames: FrameStats[] = [];

  for (let offset = 0; offset < audio.length; offset += hopLength) {
    const end = Math.min(audio.length, offset + frameLength);
    if (end <= offset) break;
    let energy = 0;
    let crossings = 0;
    let previous = audio[offset] ?? 0;
    for (let index = offset; index < end; index += 1) {
      const sample = audio[index] ?? 0;
      energy += sample * sample;
      if (index > offset && sample >= 0 !== previous >= 0) crossings += 1;
      previous = sample;
    }
    const length = end - offset;
    frames.push({
      time: offset / sampleRate,
      rms: Math.sqrt(energy / length),
      zcr: length > 1 ? crossings / (length - 1) : 0,
    });
  }

  return { frames, hopSeconds: hopLength / sampleRate };
}

function percentile(values: number[], fraction: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(fraction * sorted.length)));
  return sorted[index] ?? 0;
}

function roundMs(value: number): number {
  return Math.round(value * 1000) / 1000;
}

function mergeRanges(ranges: SpeechRange[], minGapSeconds: number): SpeechRange[] {
  const merged: SpeechRange[] = [];
  for (const [rangeStart, rangeEnd] of ranges) {
    const previous = merged[merged.length - 1];
    if (previous && rangeStart - previous[1] <= minGapSeconds) {
      previous[1] = Math.max(previous[1], rangeEnd);
    } else {
      merged.push([rangeStart, rangeEnd]);
    }
  }
  return merged;
}

/**
 * Speech activity detection without a neural network: adaptive RMS threshold
 * from the recording's own noise floor plus a zero-crossing check for hiss.
 * Deterministic, synchronous and fast enough to run on a 30-minute mixdown.
 */
export function detectSpeech(
  audio: Float32Array,
  sampleRate: number,
  options: VadOptions = {},
): SpeechRange[] {
  if (audio.length === 0 || sampleRate <= 0 || !Number.isFinite(sampleRate)) return [];

  const config = { ...DEFAULTS, ...options };
  const { frames, hopSeconds } = frameStats(audio, sampleRate, config.frameMs, config.hopMs);
  if (frames.length === 0) return [];

  const noiseFloor = Math.max(
    1e-5,
    percentile(
      frames.map((frame) => frame.rms),
      0.1,
    ),
  );
  const loudLevel = percentile(
    frames.map((frame) => frame.rms),
    0.9,
  );
  // A clip with no silence at all (e.g. a sustained take) has a noise floor that
  // looks loud. Fall back to a level relative to its own loud frames.
  const hasSilence = loudLevel > 0 && noiseFloor < loudLevel * 0.25;
  const enterThreshold = hasSilence
    ? Math.min(Math.max(config.absoluteFloor, noiseFloor * config.thresholdFactor), loudLevel * 0.6)
    : Math.max(config.absoluteFloor, loudLevel * 0.15);
  const exitThreshold = Math.max(config.absoluteFloor * 0.6, enterThreshold * 0.55);
  const hangoverFrames = Math.max(1, Math.round(config.hangoverMs / config.hopMs));

  const raw: SpeechRange[] = [];
  let inSpeech = false;
  let start = 0;
  let silenceFrames = 0;

  for (const frame of frames) {
    const voiced = frame.zcr <= config.maxZcr;
    const loud = frame.rms >= (inSpeech ? exitThreshold : enterThreshold);
    const active = loud && (voiced || frame.rms >= enterThreshold * 2.5);

    if (active) {
      silenceFrames = 0;
      if (!inSpeech) {
        inSpeech = true;
        start = frame.time;
      }
    } else if (inSpeech) {
      silenceFrames += 1;
      if (silenceFrames >= hangoverFrames) {
        const end = frame.time - (silenceFrames - 1) * hopSeconds;
        if (end > start) raw.push([start, end]);
        inSpeech = false;
      }
    }
  }

  if (inSpeech) {
    const last = frames[frames.length - 1];
    raw.push([start, last ? last.time + hopSeconds : start]);
  }

  const minSpeech = config.minSpeechMs / 1000;
  const minGap = config.minGapMs / 1000;
  const padding = config.paddingMs / 1000;
  const duration = audio.length / sampleRate;

  const padded: SpeechRange[] = raw
    .filter(([rangeStart, rangeEnd]) => rangeEnd - rangeStart >= minSpeech)
    .map<SpeechRange>(([rangeStart, rangeEnd]) => [
      Math.max(0, rangeStart - padding),
      Math.min(duration, rangeEnd + padding),
    ])
    .sort((a, b) => a[0] - b[0]);

  return mergeRanges(padded, minGap).map<SpeechRange>(([rangeStart, rangeEnd]) => [
    roundMs(rangeStart),
    roundMs(rangeEnd),
  ]);
}

/**
 * Complement of speech, filtered to real idle stretches. Auto-edit uses these
 * ranges to compress dead air without cutting into breathing room.
 */
export function detectIdle(
  audio: Float32Array,
  sampleRate: number,
  options: VadOptions & { minIdleMs?: number } = {},
): SpeechRange[] {
  if (audio.length === 0 || sampleRate <= 0) return [];
  const duration = audio.length / sampleRate;
  const minIdle = (options.minIdleMs ?? 500) / 1000;
  const speech = detectSpeech(audio, sampleRate, options);
  const idle: SpeechRange[] = [];
  let cursor = 0;

  for (const [start, end] of speech) {
    if (start - cursor >= minIdle) idle.push([roundMs(cursor), roundMs(start)]);
    cursor = Math.max(cursor, end);
  }
  if (duration - cursor >= minIdle) idle.push([roundMs(cursor), roundMs(duration)]);
  return idle;
}
