export type { RecorderCapabilities, RecorderEnvironment } from './capabilities';
export {
  detectRecorderCapabilities,
  readRecorderEnvironment,
  recordingBlockedMessage,
} from './capabilities';
export type { DeviceCatalog, DeviceOption } from './devices';
export { listDevices, toDeviceCatalog } from './devices';
export { isDisplayCaptureSupported } from './displayCapture';
export type { RecorderErrorCode } from './errors';
export { RecorderError } from './errors';
export type {
  FailedRecordingAsset,
  ImportedRecordingAsset,
  RecordedSources,
  RecordingImportResult,
  RecordingMediaImporter,
} from './importRecording';
export { importRecordingAssets, loadRecordedFile } from './importRecording';
export type { FloatingPanel, PanelFallbackReason } from './pipPanel';
export { isDocumentPipSupported } from './pipPanel';
export type { HudRect, HudRectSpace, ScreenGeometry } from './pipRects';
export { HUD_HEIGHT, HUD_MAX_WIDTH, HUD_MIN_WIDTH, HUD_WIDTH, isCompactHudSize } from './pipRects';
export { formatElapsed } from './recordingState';
export { startRecording } from './session';
export type {
  AudioPlatform,
  BrowserFamily,
  SystemAudioCapability,
  SystemAudioEnvironment,
} from './systemAudio';
export {
  buildDisplayAudioRequest,
  describeSystemAudio,
  isLoopbackLabel,
  readSystemAudioEnvironment,
} from './systemAudio';
export type {
  AssetKind,
  CaptureSurface,
  PanelMode,
  PipRectSample,
  RecordedAsset,
  RecorderPhase,
  RecordingController,
  RecordingOptions,
  RecordingResult,
  RecordingSnapshot,
  TelemetryProvider,
  TelemetryProviderContext,
} from './types';
