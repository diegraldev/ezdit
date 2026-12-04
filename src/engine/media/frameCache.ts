import {
  DEFAULT_FRAME_CACHE_BYTES,
  DEFAULT_FRAME_CACHE_ENTRIES,
  estimateFrameBytes,
  frameCovers,
  frameKey,
} from './frameMath';
import { ResidentCache, type ResidentLease } from './residentCache';

export interface CachedFrame {
  assetId: string;
  image: VideoFrame | ImageBitmap;
  timestamp: number;
  duration: number;
  width: number;
  height: number;
  /** Still images ignore the requested time. */
  static: boolean;
}

export interface FrameCacheOptions {
  maxBytes?: number;
  maxEntries?: number;
}

/** Close a decoded image without assuming which global constructor exists. */
export function closeImage(image: VideoFrame | ImageBitmap): void {
  image.close();
}

/**
 * Decoded-frame cache keyed by asset and presentation timestamp, with a
 * per-asset index so a lookup never walks the whole cache.
 */
export class FrameCache {
  private readonly resident: ResidentCache<CachedFrame>;
  private readonly byAsset = new Map<string, Set<string>>();

  constructor(options: FrameCacheOptions = {}) {
    this.resident = new ResidentCache<CachedFrame>({
      maxBytes: options.maxBytes ?? DEFAULT_FRAME_CACHE_BYTES,
      maxEntries: options.maxEntries ?? DEFAULT_FRAME_CACHE_ENTRIES,
      sizeOf: (frame) => estimateFrameBytes(frame.width, frame.height),
      dispose: (frame) => {
        try {
          closeImage(frame.image);
        } catch {
          // Closing twice is harmless; the decoder already released the frame.
        }
      },
      onEvicted: (key) => this.removeFromIndex(key),
    });
  }

  get bytes(): number {
    return this.resident.byteSize;
  }

  get size(): number {
    return this.resident.size;
  }

  /** Insert a frame, taking ownership. The returned lease must be released. */
  insert(frame: CachedFrame): ResidentLease<CachedFrame> | null {
    const key = frameKey(frame.assetId, frame.timestamp);
    const existing = this.resident.lease(key);
    if (existing) {
      const same = existing.value.image === frame.image;
      existing.release();
      if (same) return this.resident.lease(key);
    }

    const lease = this.resident.insert(key, frame);
    if (!lease) return null;
    this.index(frame.assetId).add(key);
    return lease;
  }

  /** Key of the cached frame displayed at `time`, or `null`. */
  findKey(assetId: string, time: number): string | null {
    const keys = this.byAsset.get(assetId);
    if (!keys) return null;
    for (const key of keys) {
      const frame = this.resident.peek(key);
      if (!frame) continue;
      if (frame.static || frameCovers(frame, time)) return key;
    }
    return null;
  }

  lease(key: string): ResidentLease<CachedFrame> | null {
    return this.resident.lease(key);
  }

  /** Drop every frame for an asset. Frames still in use stay alive. */
  clearAsset(assetId: string): void {
    const keys = this.byAsset.get(assetId);
    if (!keys) return;
    for (const key of [...keys]) this.resident.delete(key);
    this.byAsset.delete(assetId);
  }

  clear(): void {
    this.resident.clear();
    this.byAsset.clear();
  }

  private index(assetId: string): Set<string> {
    let keys = this.byAsset.get(assetId);
    if (!keys) {
      keys = new Set();
      this.byAsset.set(assetId, keys);
    }
    return keys;
  }

  private removeFromIndex(key: string): void {
    const hash = key.lastIndexOf('#');
    if (hash < 1) return;
    const assetId = key.slice(0, hash);
    const keys = this.byAsset.get(assetId);
    keys?.delete(key);
    if (keys && keys.size === 0) this.byAsset.delete(assetId);
  }
}
