/**
 * Export pipeline surface. The shell dialog uses `detectExportCapabilities`
 * and `planExport` to populate itself, then `exportProject` to run the export
 * and `downloadExport` to save the result.
 */
export {
  detectExportCapabilities,
  planCodecCandidates,
  resetCapabilityCache,
  selectSupportedPlan,
} from './capabilities';
export { ExportError, type ExportErrorCode, isAbortError } from './errors';
export { exportProject } from './exportProject';
export {
  collectFrameRequests,
  createExportFrameSource,
  type ExportFrameSource,
  type FrameRequest,
  frameRequestKey,
} from './frames';
export {
  applyCodecSelection,
  aspectRatio,
  buildAutoReframe,
  type CodecSelection,
  type CropBox,
  type CropSampler,
  capabilityOptions,
  createCropSampler,
  createExportReframe,
  type ExportPlan,
  type ExportRangePlan,
  type ExportSize,
  estimateExportBytes,
  estimateVideoBitrate,
  exportFilename,
  frameCount,
  hasAudibleAudio,
  planExport,
  qualityLevel,
  type ResolvedAudioSettings,
  resolveAudioSettings,
  resolveExportRange,
  resolveExportSize,
  resolveVideoBitrate,
  roundEven,
} from './plan';
export {
  containerFromFilename,
  createExportSink,
  createFileSink,
  createMemorySink,
  createStreamingSink,
  downloadExport,
  type ExportSink,
  type ExportSinkOutput,
  exportOutputBlob,
  opfsExportsAvailable,
  type PositionedWriter,
  sanitizeSinkFilename,
} from './sink';
export type * from './types';
