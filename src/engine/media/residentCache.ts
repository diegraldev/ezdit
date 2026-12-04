export interface ResidentCacheOptions<V> {
  /** Pixel budget in bytes. */
  maxBytes: number;
  /** Hard cap on entries, regardless of size. */
  maxEntries?: number;
  sizeOf: (value: V) => number;
  /** Called exactly once per value, when no lease and no cache entry reference it. */
  dispose: (value: V) => void;
  /** Called when an entry leaves the cache, even if a caller still holds it. */
  onEvicted?: (key: string, value: V) => void;
}

export interface ResidentLease<V> {
  readonly value: V;
  release(): void;
}

interface Entry<V> {
  readonly key: string;
  readonly value: V;
  readonly bytes: number;
  leases: number;
  cached: boolean;
}

/**
 * Byte-bounded LRU with reference counting.
 *
 * A value inserted into the cache is owned by the cache (one reference) plus the
 * lease returned to the caller. When the cache evicts an entry that a caller
 * still holds, the entry leaves the LRU immediately but the value is only
 * disposed after the last lease is released. This is what guarantees decoded
 * `VideoFrame`s are never closed while a renderer is still uploading them.
 */
export class ResidentCache<V> {
  private readonly entries = new Map<string, Entry<V>>();
  private readonly options: ResidentCacheOptions<V>;
  private bytes = 0;
  private highWaterMark = 0;

  constructor(options: ResidentCacheOptions<V>) {
    if (!(options.maxBytes > 0)) throw new RangeError('maxBytes must be positive');
    if (options.maxEntries !== undefined && options.maxEntries < 1) {
      throw new RangeError('maxEntries must be at least 1');
    }
    this.options = options;
  }

  get size(): number {
    return this.entries.size;
  }

  get byteSize(): number {
    return this.bytes;
  }

  /** Largest byte footprint observed, useful for tuning the budget. */
  get peakBytes(): number {
    return this.highWaterMark;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** Read without changing recency or pinning. */
  peek(key: string): V | null {
    return this.entries.get(key)?.value ?? null;
  }

  /** Pin an existing value. Returns `null` when absent. */
  lease(key: string): ResidentLease<V> | null {
    const entry = this.entries.get(key);
    if (!entry) return null;
    this.touch(entry);
    return this.addLease(entry);
  }

  /**
   * Insert a value, taking ownership. Returns a lease for the caller, or `null`
   * when the value alone exceeds the budget (it is disposed in that case).
   */
  insert(key: string, value: V): ResidentLease<V> | null {
    const bytes = Math.max(1, Math.ceil(this.options.sizeOf(value)));
    if (bytes > this.options.maxBytes) {
      this.options.dispose(value);
      return null;
    }

    const previous = this.entries.get(key);
    if (previous) {
      if (previous.value === value) return this.lease(key);
      this.evictEntry(previous);
    }

    const entry: Entry<V> = { key, value, bytes, leases: 1, cached: true };
    this.entries.set(key, entry);
    this.bytes += bytes;
    this.highWaterMark = Math.max(this.highWaterMark, this.bytes);
    this.trim();
    return this.addLease(entry);
  }

  /** Drop an entry. Values still leased stay alive until the lease is released. */
  delete(key: string): boolean {
    const entry = this.entries.get(key);
    if (!entry) return false;
    this.evictEntry(entry);
    return true;
  }

  clear(): void {
    for (const entry of [...this.entries.values()]) {
      this.evictEntry(entry);
    }
  }

  keys(): string[] {
    return [...this.entries.keys()];
  }

  private addLease(entry: Entry<V>): ResidentLease<V> {
    entry.leases += 1;
    let released = false;
    return {
      value: entry.value,
      release: () => {
        if (released) return;
        released = true;
        entry.leases -= 1;
        if (entry.leases === 0 && !entry.cached) this.options.dispose(entry.value);
      },
    };
  }

  private touch(entry: Entry<V>): void {
    this.entries.delete(entry.key);
    this.entries.set(entry.key, entry);
  }

  private trim(): void {
    const maxEntries = this.options.maxEntries ?? Number.POSITIVE_INFINITY;
    for (const entry of this.entries.values()) {
      if (this.bytes <= this.options.maxBytes && this.entries.size <= maxEntries) break;
      this.evictEntry(entry);
    }
  }

  private evictEntry(entry: Entry<V>): void {
    this.entries.delete(entry.key);
    this.bytes = Math.max(0, this.bytes - entry.bytes);
    entry.cached = false;
    this.options.onEvicted?.(entry.key, entry.value);
    entry.leases -= 1;
    if (entry.leases === 0) this.options.dispose(entry.value);
  }
}
