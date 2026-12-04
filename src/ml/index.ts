export type { AudioChunk, ChunkOptions, ChunkPlan } from './audio';
export { chunkAudio, normalizeAudio, planChunks, resampleTo16k } from './audio';
export { editCaptionText, mergeCaptions, splitCaption } from './captionEdit';
export type { CaptionLayoutOptions } from './captionLayout';
export {
  DEFAULT_CAPTION_LAYOUT,
  groupCaptionWords,
  layoutCaptions,
  layoutLines,
  wordsToCaptions,
} from './captionLayout';
export {
  DEFAULT_MASK_SMOOTHING,
  featherMask,
  MaskSmoother,
  maskToUint8,
  personAlphaFromMasks,
  smoothstep,
  thresholdMask,
} from './maskMath';
export { createMatteProcessor } from './matte';
export {
  DEFAULT_MATTE_FPS,
  DEFAULT_MATTE_MASK_WIDTH,
  DEFAULT_MATTE_MAX_BYTES,
  downsampleAlpha,
  type MatteFrameProvider,
  type MattePhase,
  type MattePlan,
  type MatteProgress,
  matteSampleIndex,
  type PreparedMatte,
  type PrepareWebcamMatteOptions,
  type ProjectMattes,
  planMatteSamples,
  prepareProjectMattes,
  prepareWebcamMatte,
  WebcamMatteController,
  type WebcamMatteControllerOptions,
} from './mattePipeline';
export { type MediapipeWasmFileset, mediapipeWasmFileset } from './mediapipeAssets';
export type {
  DownloadModelOptions,
  ModelDownloadResult,
  ModelErrorCode,
  ModelFile,
  ModelId,
  ModelInfo,
  ModelKind,
  ModelProgress,
  ModelStatus,
  ModelStatusFile,
  ModelStatusOptions,
  ModelStatusState,
  ModelVariant,
  ModelVariantId,
} from './models';
export {
  absoluteUrl,
  baseModelBytes,
  clearModelCache,
  describeModelError,
  detectMlDevice,
  downloadModel,
  fetchModelAsset,
  formatBytes,
  getModel,
  getModelStatus,
  getVariant,
  hasModelStorage,
  isModelCached,
  isWhisperModelCached,
  looksLikeHtml,
  MATTE_CACHE,
  MODEL_CACHE,
  MODELS,
  ModelError,
  modelBytes,
  modelFileCandidates,
  modelFileFormat,
  modelFiles,
  modelFilesFor,
  modelFileUrl,
  readModelFile,
  TRANSFORMERS_CACHE,
  validateModelBytes,
  whisperVariantId,
} from './models';
export {
  DEFAULT_LOCAL_MODEL_PATH,
  DEFAULT_WHISPER_MODEL,
  transcribeAudio,
  transcribeToCaptions,
  WHISPER_LANGUAGES,
} from './transcribe';
export type {
  Mask,
  MatteOptions,
  MatteProcessor,
  MatteSmoothingOptions,
  MatteSource,
  TranscribeOptions,
  Transcript,
  TranscriptProgress,
  VadOptions,
} from './types';
export type { SpeechRange } from './vad';
export { detectIdle, detectSpeech } from './vad';
