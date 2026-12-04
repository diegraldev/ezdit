/**
 * Audio-engine surface: gain envelopes, bounded chunked mixdown and the legacy
 * `renderMixdown` helper. Export imports from this barrel; editor code never
 * touches Web Audio or PCM directly.
 */
export {
  type AudioChunk,
  type DecodedAudio,
  type MixdownDecodeOptions,
  type MixdownLoader,
  type MixdownSettings,
  renderMixdownChunks,
} from './chunks';
export {
  type AudioPlacement,
  type AudioRange,
  audioCrossfadeSeconds,
  clipGainAt,
  collectAudioPlacements,
  normalizeAudioRange,
  placementSourceRange,
} from './envelope';
export {
  type AudioWindow,
  audioFrameCount,
  mixAudioWindow,
  normalizeChunkFrames,
  type PcmWindow,
  planAudioWindows,
  sourceWindowFrames,
} from './mix';
export { type MixdownClip, type MixdownOptions, renderMixdown } from './mixdown';
