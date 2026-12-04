import type { Mask, MatteSmoothingOptions, Transcript, TranscriptProgress } from './types';

export interface MatteInitMessage {
  type: 'init';
  /**
   * Optional base for a self-hosted `vision_wasm_module_internal.{js,wasm}` pair.
   * Omitted means the versioned asset bundled with the app (always available).
   */
  wasmPath?: string;
  /** Optional self-hosted model URL; omitted means the registry + cache. */
  modelPath?: string;
  delegate: 'GPU' | 'CPU';
  maxInputWidth: number;
  smoothing: MatteSmoothingOptions;
}

export interface MatteFrameMessage {
  type: 'frame';
  id: number;
  /** Ownership transfers to the worker: it is closed after segmentation. */
  frame: VideoFrame | ImageBitmap;
  timestampMs: number;
}

export type MatteWorkerRequest = MatteInitMessage | MatteFrameMessage | { type: 'dispose' };

export type MatteWorkerResponse =
  | { type: 'ready' }
  | { type: 'result'; id: number; mask: Mask }
  | { type: 'error'; id?: number; message: string };

export interface TranscribeWorkerOptions {
  model: string;
  /** `null` lets Whisper auto-detect the language. */
  language: string | null;
  device: 'auto' | 'webgpu' | 'wasm';
  allowRemoteModels: boolean;
  localModelPath: string;
}

export type TranscribeWorkerRequest =
  | {
      type: 'transcribe';
      audio: Float32Array;
      sampleRate: number;
      options: TranscribeWorkerOptions;
    }
  | { type: 'cancel' };

export type TranscribeWorkerResponse =
  | { type: 'progress'; progress: TranscriptProgress }
  | { type: 'result'; transcript: Transcript }
  | { type: 'error'; code: 'model' | 'audio' | 'aborted' | 'unknown'; message: string };
