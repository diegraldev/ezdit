/**
 * Public media-engine surface. Editor code imports from here and never touches
 * mediabunny directly.
 */
export { decodeAudioBuffer } from './audio';
export { estimateAudioBytes, placeAudioChunk, planAudioRange } from './audioMath';
export { filmstripCacheKey, MediaCacheStore, waveformCacheKey } from './cache';
// Keep existing helpers from the scaffold available while consumers migrate.
export { closeVideoSource, extractThumbnail, openVideoFile, sampleFrameAt } from './decode';
export { MediaError, type MediaErrorCode, wrapMediaError } from './errors';
export { DEFAULT_FILMSTRIP_WIDTH, MAX_FILMSTRIP_FRAMES, planFilmstripTimes } from './filmstripMath';
export { fingerprintFile } from './fingerprint';
export { type CachedFrame, FrameCache } from './frameCache';
export {
  clampTime,
  DEFAULT_FRAME_CACHE_BYTES,
  DEFAULT_FRAME_CACHE_ENTRIES,
  DEFAULT_LOOK_AHEAD_FRAMES,
  estimateFrameBytes,
  frameCovers,
  frameKey,
  frameTimeFor,
  planPrefetchTimes,
} from './frameMath';
export { FrameProvider } from './frameProvider';
export { MediaEngine } from './mediaEngine';
export { extensionOf, guessMediaKind, normalizeRotation } from './mediaKind';
export { probeMediaFile } from './metadata';
export { MediaRegistry } from './registry';
export { ResidentCache, type ResidentLease } from './residentCache';
export { SerialQueue } from './serialQueue';
export { clipEnd, isClipActive, sourceToTimeline, timelineToSource } from './time';
export type {
  AudioDecodeOptions,
  Filmstrip,
  FilmstripFrame,
  FilmstripOptions,
  FrameLease,
  FrameProviderOptions,
  FrameRequestOptions,
  MediaAsset,
  MediaEngineOptions,
  MediaKind,
  MediaMetadata,
  PrefetchOptions,
  Rotation,
  Waveform,
  WaveformOptions,
} from './types';
export {
  defaultPeakBuckets,
  MAX_PEAK_BUCKETS,
  MIN_PEAK_BUCKETS,
  normalizePeakRange,
  PEAKS_PER_SECOND,
  PeakAccumulator,
} from './waveformMath';
