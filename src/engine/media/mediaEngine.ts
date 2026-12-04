import { decodeAudioBuffer } from './audio';
import { filmstripCacheKey, MediaCacheStore, waveformCacheKey } from './cache';
import { MediaError } from './errors';
import { DEFAULT_FILMSTRIP_WIDTH, planFilmstripTimes } from './filmstripMath';
import { fingerprintFile } from './fingerprint';
import { FrameProvider } from './frameProvider';
import { probeMediaFile } from './metadata';
import { MediaRegistry } from './registry';
import type {
  AudioDecodeOptions,
  Filmstrip,
  FilmstripOptions,
  FrameLease,
  FrameRequestOptions,
  MediaAsset,
  MediaEngineOptions,
  PrefetchOptions,
  Waveform,
  WaveformOptions,
} from './types';
import { defaultPeakBuckets, normalizePeakRange } from './waveformMath';
import { MediaWorkerClient } from './workerClient';

function createAssetId(): string {
  const cryptoObject = globalThis.crypto;
  if (typeof cryptoObject?.randomUUID === 'function') return cryptoObject.randomUUID();
  return `asset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/**
 * Facade over import, frame access, thumbnails, waveforms and audio decode.
 * One instance per editor session is enough; all state is lazily created so the
 * module can be imported in tests and in non-browser environments.
 */
export class MediaEngine {
  private readonly registry = new MediaRegistry();
  private readonly frames: FrameProvider;
  private readonly cache = new MediaCacheStore();
  private readonly worker = new MediaWorkerClient();
  private readonly derivedPending = new Map<string, Promise<unknown>>();
  private disposed = false;

  constructor(options: MediaEngineOptions = {}) {
    this.frames = new FrameProvider(this.registry, {
      maxBytes: options.maxFrameBytes,
      maxEntries: options.maxFrameEntries,
      lookAheadFrames: options.lookAheadFrames,
      onError: options.onError,
    });
  }

  /**
   * Probe a local file and register it. Nothing is copied into memory: the
   * returned asset references the original `File`, and frames are read lazily.
   */
  async importFile(file: File, options: { id?: string } = {}): Promise<MediaAsset> {
    this.ensureActive();
    const metadata = await probeMediaFile(file);
    const asset: MediaAsset = {
      id: options.id ?? createAssetId(),
      name: file.name,
      file,
      metadata,
      fingerprint: fingerprintFile(file),
    };
    this.registry.add(asset);
    return asset;
  }

  register(asset: MediaAsset): void {
    this.ensureActive();
    this.registry.add(asset);
  }

  getAsset(assetId: string): MediaAsset {
    return this.registry.get(assetId);
  }

  listAssets(): MediaAsset[] {
    return this.registry.list();
  }

  get frameStats(): { frames: number; bytes: number } {
    return this.frames.stats;
  }

  /** Borrowed exact frame (provider-owned, valid until it is evicted). For a
   * frame that must survive an `await`, use `getFrameLease` and release it. */
  getFrame(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<VideoFrame | ImageBitmap> {
    return this.frames.getFrame(assetId, sourceTime, options);
  }

  /** Exact frame with an explicit lease; release it after uploading to WebGL. */
  getFrameLease(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<FrameLease> {
    return this.frames.getFrameLease(assetId, sourceTime, options);
  }

  /** Keyframe-first scrub seek. Ask again to pick up the warmed exact frame. */
  getScrubFrame(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<FrameLease> {
    return this.frames.getScrubFrame(assetId, sourceTime, options);
  }

  /** Decode ahead while the transport plays. */
  prefetch(assetId: string, fromTime: number, options: PrefetchOptions = {}): Promise<void> {
    return this.frames.prefetch(assetId, fromTime, options);
  }

  /** Filmstrip thumbnails, decoded in the worker and cached per fingerprint. */
  async getFilmstrip(assetId: string, options: FilmstripOptions = {}): Promise<Filmstrip> {
    this.ensureActive();
    const asset = this.registry.get(assetId);
    if (asset.metadata.kind === 'audio') {
      throw new MediaError('no-video', `"${asset.name}" has no video to show thumbnails for.`);
    }

    const width = Math.max(16, Math.round(options.width ?? DEFAULT_FILMSTRIP_WIDTH));
    const height =
      options.height !== undefined ? Math.max(1, Math.round(options.height)) : undefined;
    const quality = clamp(options.quality ?? 0.72, 0, 1);
    const times =
      asset.metadata.kind === 'image'
        ? [0]
        : planFilmstripTimes(asset.metadata.duration, {
            count: options.count,
            interval: options.interval,
          });
    const key = filmstripCacheKey(asset.fingerprint, width, height, times, quality);

    return this.dedupe(key, async () => {
      const cached = await this.cache.getFilmstrip(key);
      if (cached) return cached;

      const result = await this.worker.filmstrip(asset.file, {
        kind: asset.metadata.kind,
        times,
        width,
        height,
        quality,
      });
      const filmstrip: Filmstrip = {
        width: result.width,
        height: result.height,
        frames: result.frames.map((frame) => ({
          time: frame.time,
          blob: new Blob([frame.buffer], { type: 'image/webp' }),
        })),
      };
      await this.cache.putFilmstrip(key, filmstrip);
      return filmstrip;
    });
  }

  /** Audio min/max peaks for timeline waveforms, decoded in the worker. */
  async getWaveform(assetId: string, options: WaveformOptions = {}): Promise<Waveform> {
    this.ensureActive();
    options.signal?.throwIfAborted();
    const asset = this.registry.get(assetId);
    if (!asset.metadata.hasAudio) {
      throw new MediaError('no-audio', `"${asset.name}" has no audio waveform.`);
    }

    const range = normalizePeakRange(asset.metadata.duration, options.start, options.end);
    if (!(range.duration > 0)) {
      throw new MediaError('no-audio', `Cannot build a waveform for "${asset.name}".`);
    }
    const buckets = Math.max(1, Math.floor(options.buckets ?? defaultPeakBuckets(range.duration)));
    const key = waveformCacheKey(asset.fingerprint, buckets, range.start, range.end);

    return this.dedupe(key, async () => {
      const cached = await this.cache.getWaveform(key);
      if (cached) return cached;

      const result = await this.worker.peaks(asset.file, {
        buckets,
        start: range.start,
        end: range.end,
      });
      options.signal?.throwIfAborted();
      const waveform: Waveform = {
        sampleRate: result.sampleRate,
        channels: result.channels,
        duration: result.duration,
        start: result.start,
        buckets: result.buckets,
        peaks: new Float32Array(result.peaks),
      };
      await this.cache.putWaveform(key, waveform);
      return waveform;
    });
  }

  /** Decode a source window to an `AudioBuffer` for playback or mixdown. */
  decodeAudio(assetId: string, options: AudioDecodeOptions = {}): Promise<AudioBuffer> {
    return decodeAudioBuffer(this.registry.get(assetId), options);
  }

  async removeAsset(assetId: string): Promise<void> {
    const asset = this.registry.get(assetId);
    this.frames.clearAsset(assetId);
    this.registry.remove(assetId);
    await this.cache.deleteAsset(asset.fingerprint);
  }

  /** Drop decoders, worker and cached frames. Persisted thumbnails stay. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.derivedPending.clear();
    this.frames.clear();
    this.registry.dispose();
    this.worker.dispose();
  }

  private dedupe<T>(key: string, task: () => Promise<T>): Promise<T> {
    const existing = this.derivedPending.get(key);
    if (existing) return existing as Promise<T>;

    const promise = task().finally(() => {
      if (this.derivedPending.get(key) === promise) this.derivedPending.delete(key);
    });
    this.derivedPending.set(key, promise);
    return promise;
  }

  private ensureActive(): void {
    if (this.disposed) {
      throw new MediaError('cancelled', 'The media engine has been disposed.');
    }
  }
}
