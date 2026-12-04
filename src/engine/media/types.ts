/** Public types for the media engine. */

export type MediaKind = 'video' | 'audio' | 'image';

export type Rotation = 0 | 90 | 180 | 270;

/**
 * Everything the project and the UI need to know about a source file. Times are
 * in seconds, dimensions in display pixels (rotation already applied).
 */
export interface MediaMetadata {
  kind: MediaKind;
  /** Full duration in seconds. `0` for still images. */
  duration: number;
  width: number;
  height: number;
  /** Best-effort constant frame rate, `null` for audio, images and VFR-only files. */
  fps: number | null;
  videoCodec: string | null;
  audioCodec: string | null;
  hasVideo: boolean;
  hasAudio: boolean;
  rotation: Rotation;
  sampleRate: number | null;
  channels: number | null;
  /** Average bitrate in bits per second, when the container reports it. */
  bitrate: number | null;
  /** Size of the source blob in bytes. */
  fileSize: number;
  mimeType: string;
}

/** A source file registered with the engine. The blob is never copied into RAM. */
export interface MediaAsset {
  id: string;
  name: string;
  file: File;
  metadata: MediaMetadata;
  /** Stable key for persisted caches (name + size + last modified). */
  fingerprint: string;
}

/**
 * Borrowed handle to a decoded frame.
 *
 * The provider keeps its own reference while the frame is cached, so callers may
 * use `image` for as long as they hold the lease. Always call `release()` when
 * done; frames are closed deterministically once the last reference is gone.
 */
export interface FrameLease {
  readonly assetId: string;
  /** `VideoFrame` for videos, `ImageBitmap` for stills. */
  readonly image: VideoFrame | ImageBitmap;
  /** Presentation timestamp of the decoded frame, in source seconds. */
  readonly timestamp: number;
  /** Duration of the decoded frame, in seconds. */
  readonly duration: number;
  readonly width: number;
  readonly height: number;
  /**
   * `true` when the frame really is the one displayed at the requested time.
   * Scrub seeks may return the nearest keyframe first (`false`) before the exact
   * frame lands in the cache.
   */
  readonly exact: boolean;
  release(): void;
}

export interface FrameProviderOptions {
  /** Pixel budget for decoded frames. Defaults to 128 MiB. */
  maxBytes?: number;
  /** Hard cap on cached frames. Defaults to 120. */
  maxEntries?: number;
  /** Frames decoded ahead during playback. Defaults to 8. */
  lookAheadFrames?: number;
  /** Receives background decode failures (look-ahead) that no caller awaits. */
  onError?: (error: unknown) => void;
}

export interface FrameRequestOptions {
  signal?: AbortSignal;
}

export interface PrefetchOptions {
  /** How many frames to decode ahead. Defaults to `lookAheadFrames`. */
  frames?: number;
  signal?: AbortSignal;
}

export interface FilmstripOptions {
  /** Width of one thumbnail in pixels. Defaults to 160. */
  width?: number;
  /** Height of one thumbnail; derived from the source aspect ratio when omitted. */
  height?: number;
  /** Number of thumbnails. Defaults to one per `interval` seconds. */
  count?: number;
  /** Seconds between thumbnails. Defaults to 1. */
  interval?: number;
  /** WebP quality, 0..1. Defaults to 0.72. */
  quality?: number;
}

export interface FilmstripFrame {
  /** Source time the thumbnail represents, in seconds. */
  time: number;
  blob: Blob;
}

export interface Filmstrip {
  width: number;
  height: number;
  frames: FilmstripFrame[];
}

export interface WaveformOptions {
  /** Number of min/max buckets. Defaults to ~32 per second, clamped to 64..2000. */
  buckets?: number;
  start?: number;
  end?: number;
  signal?: AbortSignal;
}

export interface Waveform {
  sampleRate: number;
  channels: number;
  /** Duration of the decoded range, in seconds. */
  duration: number;
  start: number;
  /** Number of min/max buckets in `peaks`. */
  buckets: number;
  /**
   * Interleaved min/max pairs, one pair per bucket, in -1..1. Empty buckets
   * (silence or gaps) are `0, 0`.
   */
  peaks: Float32Array;
}

export interface AudioDecodeOptions {
  start?: number;
  end?: number;
  signal?: AbortSignal;
}

export interface MediaEngineOptions {
  maxFrameBytes?: number;
  maxFrameEntries?: number;
  lookAheadFrames?: number;
  onError?: (error: unknown) => void;
}
