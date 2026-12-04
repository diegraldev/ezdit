import type { CaptionWord } from '@/state/schema';

/** A person-confidence mask, 0 = background, 1 = person. Low resolution by design. */
export interface Mask {
  width: number;
  height: number;
  /** Row-major alpha values in `0..1`, `width * height` entries. */
  alpha: Float32Array;
  /** Timeline/source time this mask was produced for, in seconds. */
  timestamp: number;
}

/** Frames accepted by the matte worker. Ownership transfers to the processor. */
export type MatteSource = VideoFrame | ImageBitmap;

export interface MatteSmoothingOptions {
  /** Temporal lerp weight for the new mask, `0..1`. Lower is smoother but laggier. */
  smoothing: number;
  /** Feather radius in mask pixels. */
  feather: number;
  /** Alpha cut-off applied before feathering, `0..1`. 0 keeps the raw confidence. */
  threshold: number;
  /** Width of the soft transition around `threshold`, in alpha units. */
  softness: number;
}

export interface MatteOptions extends Partial<MatteSmoothingOptions> {
  /** Base for a self-hosted `vision_wasm_module_internal.{js,wasm}` pair. */
  wasmPath?: string;
  /** Self-hosted model URL; the default is the cached registry download. */
  modelPath?: string;
  delegate?: 'GPU' | 'CPU';
  /** Frames are downscaled to this width before inference. */
  maxInputWidth?: number;
  /** Upper bound for mask updates per second, `15..30` recommended. */
  maxFps?: number;
  /**
   * Export mode: process every frame in order with no fps throttle. Use a fresh
   * processor per export so the temporal smoother starts from a clean state.
   */
  offline?: boolean;
}

export interface MatteProcessor {
  /** Process one frame and resolve with a smoothed, feathered mask. */
  process(source: MatteSource, time: number): Promise<Mask>;
  /** Release the worker, model and GPU resources. */
  dispose(): void;
}

export interface Transcript {
  text: string;
  words: CaptionWord[];
  /** Detected or forced language, `null` when the model does not report it. */
  language: string | null;
  model: string;
  /** Audio duration in seconds. */
  duration: number;
}

export type TranscribePhase = 'loading' | 'transcribing';

export interface TranscriptProgress {
  phase: TranscribePhase;
  /** Overall progress, `0..1`. */
  progress: number;
  /** Human-readable detail for the UI, e.g. "Downloading encoder". */
  message?: string;
}

export interface TranscribeOptions {
  /** Defaults to the timestamped Whisper base checkpoint. */
  model?: string;
  /** ISO language code such as `en`, `es`. Omit or `auto` to let Whisper detect it. */
  language?: string | 'auto';
  /** WebGPU with WASM fallback is the default. */
  device?: 'auto' | 'webgpu' | 'wasm';
  /** Cancel inference; the worker is terminated and an `AbortError` is thrown. */
  signal?: AbortSignal;
  onProgress?: (progress: TranscriptProgress) => void;
  /** Set to `false` to use only self-hosted weights under `localModelPath`. */
  allowRemoteModels?: boolean;
  /** Defaults to `/models/transformers/`. */
  localModelPath?: string;
}

export interface VadOptions {
  /** Frame length in milliseconds. */
  frameMs?: number;
  /** Hop between frames in milliseconds. */
  hopMs?: number;
  /** Absolute RMS floor below which nothing is speech. */
  absoluteFloor?: number;
  /** Noise-floor multiplier used for the adaptive speech threshold. */
  thresholdFactor?: number;
  /** Frames of silence required to close a segment, in milliseconds. */
  hangoverMs?: number;
  /** Segments shorter than this are dropped, in milliseconds. */
  minSpeechMs?: number;
  /** Gaps shorter than this between segments are merged, in milliseconds. */
  minGapMs?: number;
  /** Padding added on both sides of each segment, in milliseconds. */
  paddingMs?: number;
  /** Zero-crossing rate above which a quiet frame is treated as noise. */
  maxZcr?: number;
}
