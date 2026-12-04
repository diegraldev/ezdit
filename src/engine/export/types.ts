import type { AudioCodec, VideoCodec } from 'mediabunny';
import type { AudioChunk } from '@/engine/audio/chunks';
import type { ReframeKeyframe } from '@/engine/autoedit/types';
import type { FrameLease } from '@/engine/media/types';
import type { MatteSource, RenderCursor } from '@/engine/render/types';

/** Container the shell asks for; `auto` prefers MP4 and falls back to WebM. */
export type ExportFormat = 'auto' | 'mp4' | 'webm';
export type ExportContainer = 'mp4' | 'webm';

/** Output shape. `source` keeps the project canvas aspect. */
export type ExportAspect = 'source' | '16:9' | '9:16' | '1:1';

/** Named delivery resolution used by the shell's resolution cards. */
export type ExportResolution = '720p' | '1080p' | '4k';

export type ExportQuality =
  | 'low'
  | 'medium'
  | 'high'
  | 'very-high'
  /** Shell aliases. */
  | 'draft'
  | 'balanced'
  | 'best';
export type ExportHardwarePreference =
  | 'auto'
  | 'prefer-hardware'
  | 'prefer-software'
  | 'no-preference';

/** Time range on the project timeline, in seconds. */
export interface ExportRange {
  start?: number;
  end?: number;
}

export interface ExportAudioSettings {
  /** Target audio bitrate in bits per second. Defaults to 192 kbps stereo. */
  bitrate?: number;
  /** Encoder sample rate. Defaults to 48 kHz. */
  sampleRate?: number;
  /** 1 (mono) or 2 (stereo). Defaults to stereo. */
  channels?: number;
  /** Project-level gain applied after clip volumes. Defaults to 1. */
  masterVolume?: number;
  /** Encoder chunk length in seconds. Defaults to 0.5. */
  chunkSeconds?: number;
  /** Decode-window length in seconds. Defaults to 8. */
  decodeSeconds?: number;
}

/** Where the encoded bytes go. `auto` prefers OPFS and falls back to memory. */
export type ExportTarget =
  | { type: 'auto' }
  | { type: 'memory' }
  | { type: 'opfs'; filename?: string; keepFile?: boolean }
  | { type: 'file'; handle: FileSystemFileHandle };

export interface ExportSettings {
  width?: number;
  height?: number;
  /** Shell preset; ignored when an explicit width/height is supplied. */
  resolution?: ExportResolution;
  fps?: number;
  /** Video bitrate in bits per second, or `auto` from size/fps/quality. */
  bitrate?: number | 'auto';
  format?: ExportFormat;
  aspect?: ExportAspect;
  range?: ExportRange;
  /** `false` disables audio; an object tunes the mixdown. Defaults to on. */
  audio?: boolean | ExportAudioSettings;
  quality?: ExportQuality;
  /** Seconds between keyframes. Defaults to 2. */
  keyFrameInterval?: number;
  /** How many decoded frames to keep in flight ahead of the encoder. Defaults to 2. */
  prefetchFrames?: number;
  hardwareAcceleration?: ExportHardwarePreference;
  /** Crop path for 9:16 / 1:1. `auto` follows `project.zooms`, `center` crops. */
  reframe?: 'center' | 'auto' | readonly ReframeKeyframe[];
  target?: ExportTarget;
  filename?: string;
}

export interface AudioDecodeRequest {
  start?: number;
  end?: number;
  signal?: AbortSignal;
}

/**
 * The media-engine seam. `MediaEngine` satisfies it directly; tests can pass a
 * tiny fake with pre-decoded frames and PCM.
 */
export interface ExportMedia {
  getFrameLease(
    assetId: string,
    sourceTime: number,
    options?: { signal?: AbortSignal },
  ): Promise<FrameLease>;
  decodeAudio?(assetId: string, options?: AudioDecodeRequest): Promise<AudioBuffer>;
  hasAudio?(assetId: string): boolean;
  /** Warm decoded frames ahead of the encoder. Optional but strongly recommended. */
  prefetch?(
    assetId: string,
    fromTime: number,
    options?: { frames?: number; signal?: AbortSignal },
  ): Promise<void>;
}

export interface ExportOptions extends ExportSettings {
  media: ExportMedia;
  signal?: AbortSignal;
  /**
   * Optional webcam alpha masks. Prepare them with `prepareProjectMattes()` from
   * `@/ml/mattePipeline` before calling `exportProject`; the compositor samples one per source frame.
   */
  matteSource?: MatteSource;
  /**
   * Optional synthetic cursor. Pass one prebuilt `CursorOverlay.sample(t)` result (reuse its `out`
   * object), or a provider called once per output frame with the timeline time. The compositor
   * draws it with the same SDF pass the preview uses.
   */
  cursor?: RenderCursor | ((time: number) => RenderCursor | null);
}

export type ExportPhase = 'preparing' | 'audio' | 'video' | 'finalizing' | 'done';

export interface ExportProgress {
  phase: ExportPhase;
  /** Completed output video frames. */
  frame: number;
  frames: number;
  /** 0..1, weighted by video frames. */
  percent: number;
  elapsedMs: number;
  /** Recent encode rate in frames per second. */
  fps: number;
  etaSeconds: number | null;
  encodedBytes: number;
  audioFrames: number;
  audioTotalFrames: number;
  width: number;
  height: number;
}

export interface ExportCallbacks {
  onProgress?: (progress: ExportProgress) => void;
  onPhase?: (phase: ExportPhase) => void;
  onWarning?: (message: string) => void;
}

export interface ExportTimings {
  totalMs: number;
  /** Time spent inside the compositor. */
  renderMs: number;
  /** Time spent waiting for frame decodes before each render. */
  decodeWaitMs: number;
  /** Time spent waiting for the video encoder / muxer. */
  encodeWaitMs: number;
  /** Time spent producing audio chunks. */
  audioMs: number;
  finalizeMs: number;
}

export interface ExportResult {
  /** Present when the sink kept the file in memory. */
  blob: Blob | null;
  /** Present when the sink streamed to OPFS or a File System Access handle. */
  file: File | null;
  filename: string;
  mimeType: string;
  container: ExportContainer;
  /** Full WebCodecs codec string chosen by the encoder, e.g. `avc1.640028`. */
  codec: string;
  /** Short codec family (`avc`, `hevc`, `vp9`, `av1`) for comparisons. */
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  /** Full audio codec string, e.g. `mp4a.40.2` or `opus`. */
  audioCodecString: string | null;
  width: number;
  height: number;
  fps: number;
  frames: number;
  /** Output duration in seconds. */
  durationSeconds: number;
  bytes: number;
  milliseconds: number;
  timings: ExportTimings;
  warnings: string[];
  /** Deletes a scratch OPFS file. Safe to call more than once. */
  cleanup(): Promise<void>;
}

/** Short description of an encoder candidate the browser accepted. */
export interface ProbedCodecPlan {
  container: ExportContainer;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  label: string;
  videoSupported: boolean;
  audioSupported: boolean;
  hardwareAcceleration: 'prefer-hardware' | 'prefer-software' | 'no-preference';
}

export interface ExportCapabilities {
  /** True when this browser can actually run the full pipeline at the probed size. */
  available: boolean;
  webCodecs: boolean;
  offscreenCanvas: boolean;
  webgl2: boolean;
  chosen: ProbedCodecPlan | null;
  candidates: ProbedCodecPlan[];
  notes: string[];
}

export interface CapabilityOptions {
  width?: number;
  height?: number;
  /** Shell preset; ignored when an explicit width/height is supplied. */
  resolution?: ExportResolution;
  fps?: number;
  bitrate?: number | 'auto';
  format?: ExportFormat;
  quality?: ExportQuality;
  hardwareAcceleration?: ExportHardwarePreference;
  audio?: boolean;
  audioBitrate?: number;
  audioSampleRate?: number;
  audioChannels?: number;
}

/** Encoder-facing view of one audio chunk. */
export type ExportAudioChunk = AudioChunk;
