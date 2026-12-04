import type { FrameLeaseLike, FrameLeaseProvider, FrameSource } from './types';

export type FrameProvider = TexImageSource | ((sourceTime: number) => TexImageSource | null);

/**
 * Build a frame source from a plain map. Image textures use the value as-is;
 * functions receive the source time so video can loop or seek.
 */
export function createFrameSource(frames: Record<string, FrameProvider>): FrameSource {
  return {
    getFrame(assetId, sourceTime) {
      const frame = frames[assetId];
      if (!frame) return null;
      return typeof frame === 'function' ? frame(sourceTime) : frame;
    },
  };
}

export const EMPTY_FRAME_SOURCE: FrameSource = {
  getFrame: () => null,
};

/**
 * Try `primary` first, then `fallback`. Useful for demo textures layered under
 * real decoded video: the fixture wins for its own asset ids, the media engine
 * serves everything else.
 */
export function createCompositeFrameSource(
  primary: FrameSource,
  fallback: FrameSource,
): FrameSource {
  return {
    getFrame(assetId, sourceTime) {
      const frame = primary.getFrame(assetId, sourceTime);
      if (frame) return frame;
      return fallback.getFrame(assetId, sourceTime);
    },
    frameKey(assetId, sourceTime) {
      const key = primary.frameKey?.(assetId, sourceTime);
      if (key !== undefined) return key;
      if (primary.getFrame(assetId, sourceTime)) return undefined;
      return fallback.frameKey?.(assetId, sourceTime);
    },
  };
}

interface LeaseEntry {
  lease: FrameLeaseLike | null;
  /** Increments whenever a new frame is installed; drives texture uploads. */
  key: number;
  pending: boolean;
  /** Last requested source time, so a paused playhead never re-decodes. */
  desired: number;
  failedAt: number;
  reported: boolean;
  token: number;
}

export interface LeasedFrameSourceOptions {
  /**
   * Called once per asset when a decode fails. The last good frame stays on
   * screen and the adapter retries after the playhead moves.
   */
  onError?: (error: unknown, assetId: string) => void;
  /** Seconds the playhead must move before a failed asset is retried. */
  retrySeconds?: number;
}

export interface LeasedFrameSource extends FrameSource {
  frameKey: (assetId: string, sourceTime: number) => string | number | undefined;
  /** Drop cached frames so the next call decodes again. */
  invalidate: (assetId?: string) => void;
  dispose: () => void;
}

const COVER_EPSILON = 1e-4;

function covers(lease: FrameLeaseLike, sourceTime: number): boolean {
  if (lease.duration <= COVER_EPSILON) return true;
  return (
    sourceTime >= lease.timestamp - COVER_EPSILON &&
    sourceTime < lease.timestamp + lease.duration - COVER_EPSILON
  );
}

/**
 * Async `FrameProvider.getFrameLease` behind the synchronous `FrameSource` API
 * the rAF loop needs.
 *
 * - The current lease stays pinned until a newer frame arrives, so scrubbing
 *   never flashes an empty layer.
 * - At most one decode is in flight per asset, and a still playhead never asks
 *   for the same frame twice.
 * - `frameKey` changes only when a new lease is installed, so the compositor
 *   uploads exactly one texture per decoded frame.
 */
export function createLeasedFrameSource(
  getProvider: () => FrameLeaseProvider | null,
  options: LeasedFrameSourceOptions = {},
): LeasedFrameSource {
  const entries = new Map<string, LeaseEntry>();
  const retrySeconds = options.retrySeconds ?? 0.5;
  let disposed = false;

  const releaseEntry = (entry: LeaseEntry): void => {
    entry.token += 1;
    entry.lease?.release();
    entry.lease = null;
    entry.pending = false;
  };

  const fail = (entry: LeaseEntry, error: unknown, assetId: string, time: number): void => {
    entry.pending = false;
    entry.failedAt = time;
    if (!entry.reported) {
      entry.reported = true;
      options.onError?.(error, assetId);
    }
  };

  const request = (assetId: string, entry: LeaseEntry, sourceTime: number): void => {
    const provider = getProvider();
    if (!provider) return;
    entry.pending = true;
    entry.desired = sourceTime;
    const token = entry.token;

    let pending: Promise<FrameLeaseLike>;
    try {
      pending = provider.getFrameLease(assetId, sourceTime);
    } catch (error) {
      fail(entry, error, assetId, sourceTime);
      return;
    }

    pending.then(
      (lease) => {
        if (disposed || token !== entry.token) {
          lease.release();
          return;
        }
        entry.pending = false;
        const previous = entry.lease;
        entry.lease = lease;
        entry.key += 1;
        entry.failedAt = Number.NaN;
        previous?.release();
      },
      (error: unknown) => {
        if (disposed || token !== entry.token) return;
        fail(entry, error, assetId, sourceTime);
      },
    );
  };

  const source: LeasedFrameSource = {
    getFrame(assetId, sourceTime) {
      if (disposed) return null;
      let entry = entries.get(assetId);
      if (!entry) {
        entry = {
          lease: null,
          key: 0,
          pending: false,
          desired: Number.NaN,
          failedAt: Number.NaN,
          reported: false,
          token: 0,
        };
        entries.set(assetId, entry);
      }

      const lease = entry.lease;
      if (lease && covers(lease, sourceTime)) return lease.image;

      if (!entry.pending) {
        const recentlyFailed =
          Number.isFinite(entry.failedAt) && Math.abs(sourceTime - entry.failedAt) < retrySeconds;
        if (!recentlyFailed && sourceTime !== entry.desired) {
          request(assetId, entry, sourceTime);
        }
      }
      return lease?.image ?? null;
    },

    frameKey(assetId) {
      return entries.get(assetId)?.key;
    },

    invalidate(assetId) {
      if (assetId === undefined) {
        for (const entry of entries.values()) releaseEntry(entry);
        entries.clear();
        return;
      }
      const entry = entries.get(assetId);
      if (!entry) return;
      releaseEntry(entry);
      entries.delete(assetId);
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) releaseEntry(entry);
      entries.clear();
    },
  };

  return source;
}
