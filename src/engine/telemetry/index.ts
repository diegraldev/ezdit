export { type ClockEstimate, estimateClockOffset, median, serverToLocal } from './clockSync';
export {
  CompanionClient,
  type CompanionClientOptions,
  type CompanionProviderOptions,
  createExternalTelemetryProvider,
  type ExternalTelemetryProvider,
  type VisionSource,
} from './companionClient';
export {
  type CursorDetection,
  CursorDetector,
  type CursorVisionTracker,
  createCursorVisionTracker,
  detectCursor,
  type FrameLike,
} from './cursorVision';
export { type FusionOptions, type FusionResult, fuseTrack, type VisionSample } from './fuse';
export {
  type CompanionDisplay,
  type CompanionEvent,
  type CompanionHello,
  type CompanionMessage,
  parseCompanionMessage,
} from './protocol';
export { type MonitorGeometry, normalizePoint, resolveMonitor } from './screenMap';
export type * from './types';
