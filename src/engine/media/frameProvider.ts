import type { VideoSample } from 'mediabunny';
import { MediaError, wrapMediaError } from './errors';
import { type CachedFrame, FrameCache } from './frameCache';
import {
  clampTime,
  DEFAULT_FRAME_CACHE_BYTES,
  DEFAULT_FRAME_CACHE_ENTRIES,
  DEFAULT_LOOK_AHEAD_FRAMES,
  frameCovers,
  planPrefetchTimes,
} from './frameMath';
import type { MediaRegistry } from './registry';
import type {
  FrameLease,
  FrameProviderOptions,
  FrameRequestOptions,
  MediaAsset,
  PrefetchOptions,
} from './types';

function imageKey(assetId: string): string {
  return `${assetId}#image`;
}

function imageUnsupported(asset: MediaAsset): MediaError {
  return new MediaError('no-video', `"${asset.name}" has no video frames.`);
}

/**
 * Decodes frames on demand and keeps a bounded LRU of them.
 *
 * - `getFrame` returns the exact frame displayed at a source time.
 * - `getScrubFrame` returns the nearest keyframe first so scrubbing stays
 *   responsive, then warms the exact frame for the next paint.
 * - `prefetch` decodes ahead while playback runs.
 *
 * The cache owns every decoded `VideoFrame`/`ImageBitmap`; callers receive a
 * lease and must release it. Evicted frames still in use are closed only after
 * the last lease is released, so nothing ever reads a closed frame.
 */
export class FrameProvider {
  private readonly registry: MediaRegistry;
  private readonly options: FrameProviderOptions;
  private readonly cache: FrameCache;
  private readonly pending = new Map<string, Promise<void>>();
  private readonly prefetching = new Map<string, Promise<void>>();

  constructor(registry: MediaRegistry, options: FrameProviderOptions = {}) {
    this.registry = registry;
    this.options = options;
    this.cache = new FrameCache({
      maxBytes: options.maxBytes ?? DEFAULT_FRAME_CACHE_BYTES,
      maxEntries: options.maxEntries ?? DEFAULT_FRAME_CACHE_ENTRIES,
    });
  }

  get stats(): { frames: number; bytes: number } {
    return { frames: this.cache.size, bytes: this.cache.bytes };
  }

  /**
   * Borrowed frame image. The provider keeps it alive in its cache; do not call
   * `close()` on the returned `VideoFrame` (use `getFrameLease` if you need an
   * explicit lifetime).
   */
  async getFrame(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<VideoFrame | ImageBitmap> {
    const lease = await this.getFrameLease(assetId, sourceTime, options);
    const image = lease.image;
    lease.release();
    return image;
  }

  /** Exact frame with a lease the caller releases when done drawing/uploading. */
  async getFrameLease(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<FrameLease> {
    options.signal?.throwIfAborted();
    const asset = this.registry.get(assetId);

    if (asset.metadata.kind === 'image') {
      await this.ensureImage(asset);
      const key = this.cache.findKey(asset.id, 0);
      if (!key) throw new MediaError('decode-failed', `Could not decode "${asset.name}".`);
      return this.toLease(asset, key, 0);
    }
    if (!asset.metadata.hasVideo) throw imageUnsupported(asset);

    const target = clampTime(sourceTime, asset.metadata.duration);
    await this.ensureExact(asset, target);
    options.signal?.throwIfAborted();

    const key = this.cache.findKey(asset.id, target);
    if (!key) throw new MediaError('decode-failed', `Could not decode a frame of "${asset.name}".`);
    return this.toLease(asset, key, target);
  }

  /**
   * Keyframe-first seek. When the exact frame is not cached yet, the nearest
   * preceding keyframe is decoded and returned immediately while the exact frame
   * continues decoding in the background. Call again to pick up the exact frame.
   */
  async getScrubFrame(
    assetId: string,
    sourceTime: number,
    options: FrameRequestOptions = {},
  ): Promise<FrameLease> {
    options.signal?.throwIfAborted();
    const asset = this.registry.get(assetId);
    if (asset.metadata.kind === 'image') return this.getFrameLease(assetId, 0, options);
    if (!asset.metadata.hasVideo) throw imageUnsupported(asset);

    const target = clampTime(sourceTime, asset.metadata.duration);
    const cached = this.cache.findKey(asset.id, target);
    if (cached) return this.toLease(asset, cached, target);

    const runtime = await this.registry.getVideo(asset.id);
    let keyframeTime = target;
    try {
      const packet = await runtime.queue.run(() =>
        runtime.packets.getKeyPacket(target, { metadataOnly: true }),
      );
      if (packet) keyframeTime = clampTime(packet.timestamp, asset.metadata.duration);
    } catch {
      // Keyframe inspection is an optimization; fall back to an exact decode.
    }

    if (Math.abs(keyframeTime - target) > 1e-3) {
      await this.ensureExact(asset, keyframeTime);
      const key = this.cache.findKey(asset.id, keyframeTime);
      if (key) {
        // Warm the exact frame without making the scrub wait for it.
        void this.ensureExact(asset, target).catch((error) => this.options.onError?.(error));
        return this.toLease(asset, key, target);
      }
    }

    await this.ensureExact(asset, target);
    const key = this.cache.findKey(asset.id, target);
    if (!key) throw new MediaError('decode-failed', `Could not decode a frame of "${asset.name}".`);
    return this.toLease(asset, key, target);
  }

  /** Decode the next frames ahead of the playhead. Safe to call every frame. */
  async prefetch(assetId: string, fromTime: number, options: PrefetchOptions = {}): Promise<void> {
    const asset = this.registry.get(assetId);
    if (!asset.metadata.hasVideo) return;

    const existing = this.prefetching.get(assetId);
    if (existing) return existing;

    const task = this.runPrefetch(asset, fromTime, options).catch((error) => {
      this.options.onError?.(error);
    });
    this.prefetching.set(assetId, task);
    try {
      await task;
    } finally {
      if (this.prefetching.get(assetId) === task) this.prefetching.delete(assetId);
    }
  }

  clearAsset(assetId: string): void {
    this.cache.clearAsset(assetId);
  }

  clear(): void {
    this.cache.clear();
    this.pending.clear();
    this.prefetching.clear();
  }

  private async runPrefetch(
    asset: MediaAsset,
    fromTime: number,
    options: PrefetchOptions,
  ): Promise<void> {
    const runtime = await this.registry.getVideo(asset.id);
    const fps = runtime.fps ?? asset.metadata.fps ?? 30;
    const count = options.frames ?? this.options.lookAheadFrames ?? DEFAULT_LOOK_AHEAD_FRAMES;
    const from = clampTime(fromTime, asset.metadata.duration);
    const times = planPrefetchTimes(from, fps, count).filter(
      (time) => time < asset.metadata.duration && this.cache.findKey(asset.id, time) === null,
    );
    if (times.length === 0) return;

    await runtime.queue.run(async () => {
      const samples = runtime.sink.samplesAtTimestamps(times);
      for await (const sample of samples) {
        if (options.signal?.aborted) break;
        if (sample) this.storeSample(asset.id, sample);
      }
    });
  }

  private async ensureExact(asset: MediaAsset, target: number): Promise<void> {
    if (this.cache.findKey(asset.id, target)) return;

    const pendingKey = `${asset.id}@${Math.round(target * 1000)}`;
    const existing = this.pending.get(pendingKey);
    if (existing) return existing;

    const task = (async () => {
      const runtime = await this.registry.getVideo(asset.id);
      await runtime.queue.run(async () => {
        if (this.cache.findKey(asset.id, target)) return;
        const sample = await runtime.sink.getSample(target).catch((error) => {
          throw wrapMediaError(error, 'decode-failed', `Could not decode "${asset.name}".`);
        });
        if (!sample) {
          throw new MediaError(
            'decode-failed',
            `No frame is available at ${target.toFixed(2)}s in "${asset.name}".`,
          );
        }
        this.storeSample(asset.id, sample);
      });
    })();

    this.pending.set(pendingKey, task);
    try {
      await task;
    } finally {
      if (this.pending.get(pendingKey) === task) this.pending.delete(pendingKey);
    }
  }

  private async ensureImage(asset: MediaAsset): Promise<void> {
    const key = imageKey(asset.id);
    if (this.cache.findKey(asset.id, 0)) return;

    const existing = this.pending.get(key);
    if (existing) return existing;

    const task = (async () => {
      if (typeof createImageBitmap !== 'function') {
        throw new MediaError('unsupported', 'This browser cannot decode images.');
      }
      let bitmap: ImageBitmap;
      try {
        bitmap = await createImageBitmap(asset.file);
      } catch (error) {
        throw wrapMediaError(error, 'decode-failed', `Could not decode "${asset.name}".`);
      }
      const frame: CachedFrame = {
        assetId: asset.id,
        image: bitmap,
        timestamp: 0,
        duration: 0,
        width: bitmap.width,
        height: bitmap.height,
        static: true,
      };
      const lease = this.cache.insert(frame);
      if (!lease) {
        throw new MediaError('decode-failed', `"${asset.name}" is too large to cache as a frame.`);
      }
      lease.release();
    })();

    this.pending.set(key, task);
    try {
      await task;
    } finally {
      if (this.pending.get(key) === task) this.pending.delete(key);
    }
  }

  /** Convert a decoded sample into a cached `VideoFrame`, closing the sample. */
  private storeSample(assetId: string, sample: VideoSample): void {
    try {
      const image = sample.toVideoFrame();
      const frame: CachedFrame = {
        assetId,
        image,
        timestamp: sample.timestamp,
        duration: sample.duration > 0 ? sample.duration : 1 / 30,
        width: sample.displayWidth || image.displayWidth,
        height: sample.displayHeight || image.displayHeight,
        static: false,
      };
      const lease = this.cache.insert(frame);
      // A frame larger than the whole budget is disposed by the cache and simply
      // not retained; the caller's pending exact decode will surface an error.
      lease?.release();
    } finally {
      sample.close();
    }
  }

  private toLease(asset: MediaAsset, key: string, requestedTime: number): FrameLease {
    const lease = this.cache.lease(key);
    if (!lease) {
      throw new MediaError('decode-failed', `The frame cache lost "${asset.name}".`);
    }
    const frame = lease.value;
    const span = { timestamp: frame.timestamp, duration: frame.duration };
    let released = false;

    return {
      assetId: asset.id,
      image: frame.image,
      timestamp: frame.timestamp,
      duration: frame.duration,
      width: frame.width,
      height: frame.height,
      exact: frame.static || frameCovers(span, requestedTime),
      release: () => {
        if (released) return;
        released = true;
        lease.release();
      },
    };
  }
}
