import { describe, expect, it, vi } from 'vitest';
import { ResidentCache } from './residentCache';

interface Value {
  id: string;
  bytes: number;
}

function value(id: string, bytes: number): Value {
  return { id, bytes };
}

describe('ResidentCache', () => {
  it('evicts the least recently used entry when over budget', () => {
    const dispose = vi.fn();
    const cache = new ResidentCache<Value>({ maxBytes: 100, sizeOf: (v) => v.bytes, dispose });

    cache.insert('a', value('a', 40))?.release();
    cache.insert('b', value('b', 40))?.release();
    cache.lease('a')?.release();
    cache.insert('c', value('c', 40))?.release();

    expect(cache.has('a')).toBe(true);
    expect(cache.has('b')).toBe(false);
    expect(cache.has('c')).toBe(true);
    expect(cache.byteSize).toBe(80);
    expect(dispose).toHaveBeenCalledWith(value('b', 40));
  });

  it('keeps leased values alive after eviction and disposes on release', () => {
    const dispose = vi.fn();
    const cache = new ResidentCache<Value>({ maxBytes: 80, sizeOf: (v) => v.bytes, dispose });

    const pinned = cache.insert('a', value('a', 40));
    expect(pinned).not.toBeNull();
    cache.insert('b', value('b', 40))?.release();
    cache.insert('c', value('c', 40))?.release();

    expect(cache.has('a')).toBe(false);
    expect(dispose).not.toHaveBeenCalledWith(value('a', 40));

    pinned?.release();
    expect(dispose).toHaveBeenCalledWith(value('a', 40));
  });

  it('disposes and rejects values larger than the whole budget', () => {
    const dispose = vi.fn();
    const cache = new ResidentCache<Value>({ maxBytes: 50, sizeOf: (v) => v.bytes, dispose });

    expect(cache.insert('huge', value('huge', 51))).toBeNull();
    expect(cache.size).toBe(0);
    expect(dispose).toHaveBeenCalledWith(value('huge', 51));
  });

  it('honours the entry cap', () => {
    const cache = new ResidentCache<Value>({
      maxBytes: 10_000,
      maxEntries: 2,
      sizeOf: (v) => v.bytes,
      dispose: () => undefined,
    });

    cache.insert('a', value('a', 1))?.release();
    cache.insert('b', value('b', 1))?.release();
    cache.insert('c', value('c', 1))?.release();

    expect(cache.size).toBe(2);
    expect(cache.has('a')).toBe(false);
    expect(cache.has('c')).toBe(true);
  });

  it('replaces an existing key and disposes the previous value once', () => {
    const dispose = vi.fn();
    const cache = new ResidentCache<Value>({ maxBytes: 100, sizeOf: (v) => v.bytes, dispose });

    cache.insert('a', value('a', 10))?.release();
    cache.insert('a', value('a2', 20))?.release();

    expect(cache.size).toBe(1);
    expect(cache.peek('a')?.id).toBe('a2');
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith(value('a', 10));
  });

  it('ignores duplicate lease releases and disposes exactly once', () => {
    const dispose = vi.fn();
    const cache = new ResidentCache<Value>({ maxBytes: 100, sizeOf: (v) => v.bytes, dispose });
    const lease = cache.insert('a', value('a', 10));
    if (!lease) throw new Error('insert failed');

    lease.release();
    lease.release();
    cache.clear();

    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it('tracks the peak footprint', () => {
    const cache = new ResidentCache<Value>({
      maxBytes: 100,
      sizeOf: (v) => v.bytes,
      dispose: () => undefined,
    });
    cache.insert('a', value('a', 40))?.release();
    cache.insert('b', value('b', 40))?.release();
    expect(cache.peakBytes).toBe(80);
  });
});
