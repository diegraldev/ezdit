import { describe, expect, it, vi } from 'vitest';
import { type CachedFrame, FrameCache } from './frameCache';

function fakeFrame(
  assetId: string,
  timestamp: number,
  options: { width?: number; height?: number; static?: boolean } = {},
): { frame: CachedFrame; close: ReturnType<typeof vi.fn> } {
  const close = vi.fn();
  const width = options.width ?? 4;
  const height = options.height ?? 4;
  return {
    close,
    frame: {
      assetId,
      image: { close } as unknown as ImageBitmap,
      timestamp,
      duration: 1 / 30,
      width,
      height,
      static: options.static ?? false,
    },
  };
}

describe('FrameCache', () => {
  it('finds the cached frame displayed at a time', () => {
    const cache = new FrameCache();
    const first = fakeFrame('a', 0);
    const second = fakeFrame('a', 1);
    cache.insert(first.frame)?.release();
    cache.insert(second.frame)?.release();

    expect(cache.findKey('a', 0.01)).not.toBeNull();
    expect(cache.findKey('a', 1.01)).not.toBeNull();
    expect(cache.findKey('b', 0)).toBeNull();
  });

  it('serves still images regardless of the requested time', () => {
    const cache = new FrameCache();
    const image = fakeFrame('a', 0, { static: true });
    cache.insert(image.frame)?.release();

    expect(cache.findKey('a', 12)).not.toBeNull();
  });

  it('closes frames when they leave the cache', () => {
    const cache = new FrameCache({ maxBytes: 60, maxEntries: 3 });
    const first = fakeFrame('a', 0);
    const second = fakeFrame('a', 1);
    const third = fakeFrame('a', 2);

    cache.insert(first.frame)?.release();
    cache.insert(second.frame)?.release();
    expect(first.close).not.toHaveBeenCalled();

    cache.insert(third.frame)?.release();
    expect(first.close).toHaveBeenCalledTimes(1);
  });

  it('defers closing a frame that is still leased', () => {
    const cache = new FrameCache();
    const pinned = fakeFrame('a', 0);
    const lease = cache.insert(pinned.frame);
    expect(lease).not.toBeNull();

    cache.clearAsset('a');
    expect(pinned.close).not.toHaveBeenCalled();

    lease?.release();
    expect(pinned.close).toHaveBeenCalledTimes(1);
  });

  it('does not close a lease twice', () => {
    const cache = new FrameCache();
    const pinned = fakeFrame('a', 0);
    const lease = cache.insert(pinned.frame);
    lease?.release();
    lease?.release();
    cache.clearAsset('a');
    expect(pinned.close).toHaveBeenCalledTimes(1);
  });

  it('tracks bytes and entry count', () => {
    const cache = new FrameCache({ maxBytes: 1000 });
    cache.insert(fakeFrame('a', 0, { width: 10, height: 10 }).frame)?.release();
    expect(cache.size).toBe(1);
    expect(cache.bytes).toBe(150);
  });

  it('closes a frame that cannot fit the whole budget', () => {
    const cache = new FrameCache({ maxBytes: 150 });
    const huge = fakeFrame('a', 0, { width: 100, height: 100 });

    expect(cache.insert(huge.frame)).toBeNull();
    expect(cache.size).toBe(0);
    expect(cache.findKey('a', 0)).toBeNull();
    expect(huge.close).toHaveBeenCalledTimes(1);
  });

  it('replaces a stale frame under the same key', () => {
    const cache = new FrameCache();
    const stale = fakeFrame('a', 1);
    const fresh = fakeFrame('a', 1);

    cache.insert(stale.frame)?.release();
    cache.insert(fresh.frame)?.release();

    expect(cache.size).toBe(1);
    expect(stale.close).toHaveBeenCalledTimes(1);
    expect(cache.lease(cache.findKey('a', 1) ?? '')?.value).toBe(fresh.frame);
  });
});
