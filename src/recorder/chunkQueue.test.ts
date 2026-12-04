import { describe, expect, it } from 'vitest';
import { ChunkBacklog } from './chunkQueue';

describe('ChunkBacklog', () => {
  it('tracks pending chunks and bytes until they are written', () => {
    const backlog = new ChunkBacklog();
    expect(backlog.enqueue(1_000)).toBe(false);
    expect(backlog.enqueue(2_000)).toBe(false);
    expect(backlog.pendingBytes).toBe(3_000);
    expect(backlog.pendingChunks).toBe(2);

    backlog.settle(1_000);
    expect(backlog.pendingBytes).toBe(2_000);
    expect(backlog.pendingChunks).toBe(1);
    expect(backlog.congested).toBe(false);
  });

  it('reports congestion once and clears it only when fully drained', () => {
    const backlog = new ChunkBacklog({ highWaterBytes: 5_000 });
    expect(backlog.enqueue(4_000)).toBe(false);
    expect(backlog.enqueue(2_000)).toBe(true);
    expect(backlog.congested).toBe(true);

    // Further chunks must not repeat the warning.
    expect(backlog.enqueue(1_000)).toBe(false);
    expect(backlog.congested).toBe(true);

    // Still above zero: not drained yet.
    expect(backlog.settle(2_000)).toBe(false);
    expect(backlog.congested).toBe(true);
    expect(backlog.pendingBytes).toBe(5_000);

    expect(backlog.settle(4_000)).toBe(false);
    expect(backlog.congested).toBe(true);
    expect(backlog.pendingBytes).toBe(1_000);

    // The last chunk drains the queue and clears the episode.
    expect(backlog.settle(1_000)).toBe(true);
    expect(backlog.congested).toBe(false);
    expect(backlog.pendingBytes).toBe(0);
  });

  it('returns true when the last congested chunk settles', () => {
    const backlog = new ChunkBacklog({ highWaterBytes: 100 });
    expect(backlog.enqueue(150)).toBe(true);
    expect(backlog.settle(100)).toBe(false);
    expect(backlog.settle(50)).toBe(true);
    expect(backlog.congested).toBe(false);
    expect(backlog.pendingBytes).toBe(0);
  });

  it('ignores invalid sizes and never goes below zero', () => {
    const backlog = new ChunkBacklog({ highWaterBytes: 100 });
    expect(backlog.enqueue(Number.NaN)).toBe(false);
    expect(backlog.enqueue(-50)).toBe(false);
    expect(backlog.pendingBytes).toBe(0);
    expect(backlog.pendingChunks).toBe(2);

    backlog.settle(500);
    expect(backlog.pendingBytes).toBe(0);
    expect(backlog.pendingChunks).toBe(1);
    backlog.settle(0);
    expect(backlog.pendingChunks).toBe(0);

    backlog.reset();
    expect(backlog.pendingBytes).toBe(0);
    expect(backlog.pendingChunks).toBe(0);
    expect(backlog.congested).toBe(false);
  });

  it('normalizes fractional thresholds and byte counts', () => {
    const backlog = new ChunkBacklog({ highWaterBytes: 10.4 });
    expect(backlog.highWaterBytes).toBe(10);
    backlog.enqueue(10.6);
    expect(backlog.pendingBytes).toBe(11);
    expect(backlog.congested).toBe(true);
  });
});
