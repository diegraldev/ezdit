export interface ChunkBacklogOptions {
  /** Pending bytes that mean the storage writer is falling behind. Default 8 MiB. */
  highWaterBytes?: number;
}

function toBytes(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/**
 * Pure accounting for the OPFS write queue. The sink calls `enqueue` when MediaRecorder hands over
 * a chunk and `settle` when that chunk has reached disk.
 *
 * `MediaRecorder` has no backpressure API, so the sink cannot slow the encoder down. What it can do
 * is keep every chunk on a single serial queue, never buffer the whole take, and report the moment
 * storage falls behind (`enqueue` returns `true` once per episode). The session turns that into a
 * readable warning instead of silently growing the in-memory queue.
 */
export class ChunkBacklog {
  private pending = 0;
  private chunks = 0;
  private high = false;
  readonly highWaterBytes: number;

  constructor(options: ChunkBacklogOptions = {}) {
    const requested = options.highWaterBytes ?? 8 * 1024 * 1024;
    this.highWaterBytes = Math.max(1, Math.round(requested));
  }

  /** Returns `true` exactly once per congestion episode. */
  enqueue(bytes: number): boolean {
    this.pending += toBytes(bytes);
    this.chunks += 1;
    if (this.high || this.pending < this.highWaterBytes) return false;
    this.high = true;
    return true;
  }

  /** Returns `true` when a congested queue has fully drained. */
  settle(bytes: number): boolean {
    this.pending = Math.max(0, this.pending - toBytes(bytes));
    this.chunks = Math.max(0, this.chunks - 1);
    if (!this.high || this.pending > 0) return false;
    this.high = false;
    return true;
  }

  get pendingBytes(): number {
    return this.pending;
  }

  get pendingChunks(): number {
    return this.chunks;
  }

  get congested(): boolean {
    return this.high;
  }

  reset(): void {
    this.pending = 0;
    this.chunks = 0;
    this.high = false;
  }
}
