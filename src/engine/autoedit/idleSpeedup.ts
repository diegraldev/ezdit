/**
 * Idle speed-up: find stretches with no pointer/click/keyboard activity and no speech, then
 * compress them to 4x–8x with eased ramps. The resulting `SpeedMap` is a pure, monotonic
 * source-time ↔ output-time mapping shared by preview, export and audio.
 */

import type { TelemetryTrack } from '../telemetry/types';
import { trackDuration } from './autoZoom';
import { clamp, smoothstep } from './motion';
import type { SpeechSpan, SpeedMap, SpeedSegment } from './types';

export interface SpeechRange {
  start: number;
  end: number;
}

export interface AudioBufferLike {
  sampleRate: number;
  getChannelData(channel: number): Float32Array;
}

export type AudioInput = Float32Array | AudioBufferLike;

export interface VadOptions {
  /** Analysis window, seconds. */
  window?: number;
  /** RMS threshold for speech (linear, ~0.02 ≈ −34 dBFS). */
  threshold?: number;
  /** Shortest accepted speech run, seconds. */
  minSpeech?: number;
  /** Silence required to close a speech run, seconds. */
  minSilence?: number;
  /** Speech runs closer than this are merged, seconds. */
  mergeGap?: number;
  /** Padding added to each side, seconds. */
  padding?: number;
}

export interface SpeedupOptions {
  /** Speech ranges, already known (e.g. from Whisper). */
  speech?: readonly SpeechSpan[];
  /** Fallback audio for the RMS VAD when `speech` is empty. */
  audio?: AudioInput;
  /** Sample rate when `audio` is a plain Float32Array. */
  audioSampleRate?: number;
  vad?: VadOptions;
  /** Explicit recording duration, seconds. */
  endTime?: number;
  /** Activity events closer than this belong to the same burst (default 0.5 s). */
  activityGap?: number;
  /** Shortest idle gap worth speeding up, after padding. */
  minInactive?: number;
  /** Real-time padding kept at both ends of a speed segment. */
  padding?: number;
  /** Keep a little real-time at the start and end of the recording. */
  edgeGuard?: number;
  minSpeed?: number;
  maxSpeed?: number;
  /** Ramp length inside each speed segment, seconds. */
  ramp?: number;
}

function isTupleSpan(span: SpeechSpan): span is readonly [number, number] {
  return Array.isArray(span);
}

function normalizeSpans(spans: readonly SpeechSpan[]): SpeechRange[] {
  const ranges: SpeechRange[] = [];
  for (const span of spans) {
    const start = isTupleSpan(span) ? span[0] : span.start;
    const end = isTupleSpan(span) ? span[1] : span.end;
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    if (end <= start) continue;
    ranges.push({ start: Math.max(0, start), end });
  }
  ranges.sort((a, b) => a.start - b.start);
  return ranges;
}

function mergeRanges(ranges: readonly SpeechRange[], joinGap = 0): SpeechRange[] {
  const merged: SpeechRange[] = [];
  for (const range of ranges) {
    const last = merged.at(-1);
    if (last && range.start - last.end <= joinGap) {
      last.end = Math.max(last.end, range.end);
    } else {
      merged.push({ start: range.start, end: range.end });
    }
  }
  return merged;
}

function channelOf(
  audio: AudioInput,
  sampleRate?: number,
): { samples: Float32Array; rate: number } {
  if (audio instanceof Float32Array) {
    return { samples: audio, rate: Math.max(1, sampleRate ?? 48000) };
  }
  return { samples: audio.getChannelData(0), rate: Math.max(1, audio.sampleRate) };
}

/** Simple RMS energy VAD with hysteresis. Deterministic and allocation-light. */
export function detectSpeechRanges(
  audio: AudioInput,
  sampleRate?: number,
  options: VadOptions = {},
): SpeechRange[] {
  const { samples, rate } = channelOf(audio, sampleRate);
  if (samples.length === 0) return [];
  const window = Math.max(0.01, options.window ?? 0.03);
  const threshold = Math.max(1e-5, options.threshold ?? 0.02);
  const low = threshold * 0.6;
  const minSpeech = Math.max(0, options.minSpeech ?? 0.25);
  const minSilence = Math.max(0.05, options.minSilence ?? 0.3);
  const mergeGap = Math.max(0, options.mergeGap ?? 0.3);
  const padding = Math.max(0, options.padding ?? 0.05);

  const windowSamples = Math.max(1, Math.round(window * rate));
  const hopSamples = Math.max(1, Math.round(0.02 * rate));
  const hop = hopSamples / rate;
  const duration = samples.length / rate;
  const ranges: SpeechRange[] = [];

  let speaking = false;
  let start = 0;
  let quietRun = 0;
  let quietStart = 0;

  for (let offset = 0; offset + windowSamples <= samples.length; offset += hopSamples) {
    let sum = 0;
    for (let index = offset; index < offset + windowSamples; index += 1) {
      const value = samples[index] ?? 0;
      sum += value * value;
    }
    const rms = Math.sqrt(sum / windowSamples);
    const t = offset / rate;

    if (!speaking) {
      if (rms >= threshold) {
        speaking = true;
        start = t;
        quietRun = 0;
      }
      continue;
    }

    if (rms >= low) {
      quietRun = 0;
      continue;
    }
    if (quietRun === 0) quietStart = t;
    quietRun += 1;
    if (quietRun * hop >= minSilence) {
      const end = quietStart;
      if (end - start >= minSpeech) ranges.push({ start, end });
      speaking = false;
      quietRun = 0;
    }
  }

  if (speaking) {
    const end = duration;
    if (end - start >= minSpeech) ranges.push({ start, end });
  }

  return mergeRanges(
    ranges.map((range) => ({
      start: Math.max(0, range.start - padding),
      end: Math.min(duration, range.end + padding),
    })),
    mergeGap,
  );
}

function collectActivityTimes(track: TelemetryTrack): number[] {
  const times: number[] = [];
  for (const event of track.events) {
    if (!Number.isFinite(event.t)) continue;
    if (
      event.kind === 'move' ||
      event.kind === 'down' ||
      event.kind === 'up' ||
      event.kind === 'wheel' ||
      event.kind === 'key'
    ) {
      times.push(event.t);
    }
  }
  times.sort((a, b) => a - b);
  return times;
}

function activityRanges(
  times: readonly number[],
  joinGap: number,
  duration: number,
): SpeechRange[] {
  const ranges: SpeechRange[] = [];
  let start = -1;
  let end = -1;
  for (const time of times) {
    if (time < 0 || time > duration) continue;
    if (start < 0) {
      start = time;
      end = time;
    } else if (time - end <= joinGap) {
      end = time;
    } else {
      ranges.push({ start, end });
      start = time;
      end = time;
    }
  }
  if (start >= 0) ranges.push({ start, end });
  return ranges;
}

function pickSpeed(duration: number, minSpeed: number, maxSpeed: number): number {
  const low = Math.max(1, Math.min(minSpeed, maxSpeed));
  const high = Math.max(low, maxSpeed);
  if (high <= low) return low;
  const middle = Math.min(high, Math.max(low, 6));
  if (duration >= 7) return high;
  if (duration >= 3.5) return middle;
  return low;
}

/**
 * Plan speed segments. Activity is the union of pointer/click/key events and speech; the
 * complement becomes candidates, which are padded, filtered by `minInactive` and given a speed
 * based on their length.
 */
export function planSpeedSegments(
  track: TelemetryTrack,
  options: SpeedupOptions = {},
): SpeedSegment[] {
  const duration = trackDuration(track, options.endTime);
  if (duration <= 0) return [];
  const activityGap = Math.max(0, options.activityGap ?? 0.5);
  const minInactive = Math.max(0.1, options.minInactive ?? 2);
  const padding = Math.max(0, options.padding ?? 0.25);
  const edgeGuard = Math.max(0, options.edgeGuard ?? 0.4);
  const minSpeed = Math.max(1, options.minSpeed ?? 4);
  const maxSpeed = Math.max(minSpeed, options.maxSpeed ?? 8);
  const ramp = Math.max(0, options.ramp ?? 0.35);

  const times = collectActivityTimes(track);
  const speech =
    options.speech && options.speech.length > 0
      ? normalizeSpans(options.speech)
      : options.audio
        ? detectSpeechRanges(options.audio, options.audioSampleRate, options.vad)
        : [];

  const active = mergeRanges(
    [...activityRanges(times, activityGap, duration), ...speech].sort((a, b) => a.start - b.start),
    0,
  );

  const limitStart = Math.min(duration, edgeGuard);
  const limitEnd = Math.max(limitStart, duration - edgeGuard);
  const gaps: SpeechRange[] = [];
  let cursor = limitStart;
  for (const range of active) {
    if (range.start > cursor) gaps.push({ start: cursor, end: Math.min(range.start, limitEnd) });
    cursor = Math.max(cursor, range.end);
    if (cursor >= limitEnd) break;
  }
  if (cursor < limitEnd) gaps.push({ start: cursor, end: limitEnd });

  const segments: SpeedSegment[] = [];
  for (const gap of gaps) {
    const start = gap.start + padding;
    const end = gap.end - padding;
    if (end - start < minInactive) continue;
    const length = end - start;
    const rampIn = Math.min(ramp, length * 0.25);
    const rampOut = Math.min(ramp, length * 0.25);
    segments.push({
      id: `speed-${segments.length}`,
      start,
      end,
      speed: pickSpeed(length, minSpeed, maxSpeed),
      rampIn,
      rampOut,
    });
  }
  return segments;
}

// 8-point Gauss–Legendre nodes/weights on [-1, 1]. Integrating 1/speed is smooth, so eight
// points give far more accuracy than a linear ramp needs without any allocation per call.
const GAUSS_NODES = [
  -0.960_289_856_5, -0.796_666_477_4, -0.525_532_409_9, -0.183_434_642_5, 0.183_434_642_5,
  0.525_532_409_9, 0.796_666_477_4, 0.960_289_856_5,
] as const;
const GAUSS_WEIGHTS = [
  0.101_228_536, 0.222_381_034_5, 0.313_706_645_9, 0.362_683_783_4, 0.362_683_783_4,
  0.313_706_645_9, 0.222_381_034_5, 0.101_228_536,
] as const;

interface PreparedSegment {
  segment: SpeedSegment;
  outStart: number;
  outLength: number;
}

function speedInside(segment: SpeedSegment, t: number): number {
  const length = segment.end - segment.start;
  if (length <= 0) return 1;
  const local = t - segment.start;
  if (segment.rampIn > 0 && local < segment.rampIn) {
    return 1 + (segment.speed - 1) * smoothstep(local / segment.rampIn);
  }
  if (segment.rampOut > 0 && local > length - segment.rampOut) {
    return 1 + (segment.speed - 1) * smoothstep((length - local) / segment.rampOut);
  }
  return segment.speed;
}

function integrateInverse(segment: SpeedSegment, from: number, to: number): number {
  if (to <= from) return 0;
  const half = (to - from) / 2;
  const middle = (from + to) / 2;
  let sum = 0;
  for (let index = 0; index < GAUSS_NODES.length; index += 1) {
    const node = GAUSS_NODES[index] ?? 0;
    const weight = GAUSS_WEIGHTS[index] ?? 0;
    sum += weight / speedInside(segment, middle + half * node);
  }
  return sum * half;
}

function outputLength(segment: SpeedSegment): number {
  return integrateInverse(segment, segment.start, segment.end);
}

function partialOutput(segment: SpeedSegment, t: number): number {
  const length = segment.end - segment.start;
  const speed = Math.max(1, segment.speed);
  const local = clamp(t - segment.start, 0, length);
  const rampIn = Math.min(segment.rampIn, length);
  const rampOut = Math.min(segment.rampOut, length - rampIn);
  const afterRampIn =
    rampIn > 0 ? integrateInverse(segment, segment.start, segment.start + rampIn) : 0;
  if (local <= rampIn) {
    return integrateInverse(segment, segment.start, segment.start + local);
  }
  const flatEnd = length - rampOut;
  if (local <= flatEnd) {
    return afterRampIn + (local - rampIn) / speed;
  }
  const afterFlat = afterRampIn + Math.max(0, flatEnd - rampIn) / speed;
  return afterFlat + integrateInverse(segment, segment.start + flatEnd, segment.start + local);
}

function sanitizeSegments(
  segments: readonly SpeedSegment[],
  totalDuration: number,
): SpeedSegment[] {
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const clean: SpeedSegment[] = [];
  let previousEnd = 0;
  for (const segment of sorted) {
    if (!Number.isFinite(segment.start) || !Number.isFinite(segment.end)) continue;
    const start = clamp(Math.max(segment.start, previousEnd), 0, totalDuration);
    const end = clamp(segment.end, 0, totalDuration);
    if (!(end - start > 0.01)) continue;
    const length = end - start;
    let rampIn = Math.max(0, Number.isFinite(segment.rampIn) ? segment.rampIn : 0);
    let rampOut = Math.max(0, Number.isFinite(segment.rampOut) ? segment.rampOut : 0);
    if (rampIn + rampOut > length) {
      const factor = length / (rampIn + rampOut);
      rampIn *= factor;
      rampOut *= factor;
    }
    clean.push({
      id: segment.id || `speed-${clean.length}`,
      start,
      end,
      speed: Math.max(1, Number.isFinite(segment.speed) ? segment.speed : 1),
      rampIn,
      rampOut,
    });
    previousEnd = end;
  }
  return clean;
}

/**
 * Build the pure time map. Segments are sanitized, overlap is clipped, ramps are fitted inside
 * each segment and every query is answered without allocating.
 */
export function createSpeedMap(segments: readonly SpeedSegment[], totalDuration: number): SpeedMap {
  const total = Math.max(0, Number.isFinite(totalDuration) ? totalDuration : 0);
  const clean = sanitizeSegments(segments, total);
  const prepared: PreparedSegment[] = [];
  let outputCursor = 0;
  let sourceCursor = 0;
  for (const segment of clean) {
    outputCursor += Math.max(0, segment.start - sourceCursor);
    const outLength = outputLength(segment);
    prepared.push({ segment, outStart: outputCursor, outLength });
    outputCursor += outLength;
    sourceCursor = segment.end;
  }

  const speedAt = (t: number): number => {
    if (!(t >= 0) || t > total) return 1;
    for (const item of prepared) {
      if (t < item.segment.start) return 1;
      if (t <= item.segment.end) return speedInside(item.segment, t);
    }
    return 1;
  };

  const sourceToOutput = (t: number): number => {
    if (!(t > 0)) return 0;
    if (t >= total) return Math.max(0, outputCursor + (total - sourceCursor));
    let index = -1;
    for (let position = 0; position < prepared.length; position += 1) {
      const item = prepared[position];
      if (item && item.segment.start <= t) index = position;
      else break;
    }
    const item = prepared[index];
    if (!item) return t;
    if (t <= item.segment.end) return item.outStart + partialOutput(item.segment, t);
    return item.outStart + item.outLength + (t - item.segment.end);
  };

  const outputDuration = sourceToOutput(total);

  const outputToSource = (output: number): number => {
    if (!(output > 0)) return 0;
    if (output >= outputDuration) return total;
    let low = 0;
    let high = total;
    for (let iteration = 0; iteration < 48; iteration += 1) {
      const middle = (low + high) / 2;
      if (sourceToOutput(middle) < output) low = middle;
      else high = middle;
    }
    return (low + high) / 2;
  };

  return {
    segments: clean,
    totalDuration: total,
    outputDuration,
    speedAt,
    sourceToOutput,
    outputToSource,
  };
}

/** Convenience: plan + time map in one call. */
export function planIdleSpeedup(track: TelemetryTrack, options: SpeedupOptions = {}): SpeedMap {
  const duration = trackDuration(track, options.endTime);
  return createSpeedMap(planSpeedSegments(track, options), duration);
}
