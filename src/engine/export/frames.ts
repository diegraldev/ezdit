import { timelineToSource } from '@/engine/media/time';
import {
  createLeasedFrameSource,
  type FrameLeaseProvider,
  type LeasedFrameSource,
} from '@/engine/render';
import { clipAlphaAt } from '@/engine/render/layout';
import type { Project } from '@/state/schema';
import type { ExportMedia } from './types';

/** One decoded frame the compositor will ask for while drawing `time`. */
export interface FrameRequest {
  assetId: string;
  sourceTime: number;
  key: string;
}

/**
 * Stable request identity. Source times are rounded to microseconds so the
 * exact float the scene builder computes for a layer and the value collected
 * for the prefetcher always land on the same key.
 */
export function frameRequestKey(assetId: string, sourceTime: number): string {
  const time = Math.abs(sourceTime) < 1e-9 ? 0 : sourceTime;
  return `${assetId}@${time.toFixed(6)}`;
}

/**
 * Every frame the next `compositor.render` call can sample: visible video
 * clips (including crossfade extensions) plus image/video backgrounds. Clips
 * without a media asset are procedural and need no decode.
 */
export function collectFrameRequests(project: Project, time: number): FrameRequest[] {
  const requests = new Map<string, FrameRequest>();
  const add = (assetId: string, sourceTime: number): void => {
    const key = frameRequestKey(assetId, sourceTime);
    if (!requests.has(key)) requests.set(key, { assetId, sourceTime, key });
  };

  const background = project.background;
  const backgroundAsset = background.assetId ?? background.url;
  if ((background.type === 'image' || background.type === 'video') && backgroundAsset) {
    const sourceTime =
      background.type === 'video' && background.duration && background.duration > 0
        ? time % background.duration
        : 0;
    add(backgroundAsset, sourceTime);
  }

  for (const track of project.tracks) {
    if (track.muted || track.kind !== 'video') continue;
    for (const clip of track.clips) {
      if (clip.kind === 'audio' || !clip.mediaId) continue;
      if (clipAlphaAt(track, clip, time) <= 0) continue;
      const sourceTime = clip.kind === 'image' ? 0 : Math.max(0, timelineToSource(clip, time));
      add(clip.mediaId, sourceTime);
    }
  }

  return [...requests.values()];
}

export interface ExportFrameSource {
  /** Canonical renderer adapter; pass this to `compositor.render`. */
  source: LeasedFrameSource;
  /**
   * Kick off and await the decodes for one output frame, then report how many
   * requested assets still have no image. The compositor never sees a frame
   * that has not finished decoding, so export output is exact.
   */
  prime(requests: readonly FrameRequest[]): Promise<number>;
  dispose(): void;
}

/**
 * `createLeasedFrameSource` is asynchronous under a synchronous `getFrame`.
 * Export must not render a half-decoded frame, so this adapter records the
 * provider promises and waits for them between frames. Leases stay pinned by
 * the renderer until the next decoded frame replaces them.
 */
export function createExportFrameSource(
  media: ExportMedia,
  options: { signal?: AbortSignal; onError?: (message: string) => void } = {},
): ExportFrameSource {
  const pending = new Map<string, Promise<void>>();
  const provider: FrameLeaseProvider = {
    getFrameLease(assetId, sourceTime) {
      const promise = media.getFrameLease(assetId, sourceTime, { signal: options.signal });
      const settled = promise.then(
        () => undefined,
        () => undefined,
      );
      pending.set(assetId, settled);
      void settled.finally(() => {
        if (pending.get(assetId) === settled) pending.delete(assetId);
      });
      return promise;
    },
  };

  const source = createLeasedFrameSource(() => provider, {
    onError: (error, assetId) => {
      const detail = error instanceof Error && error.message ? ` ${error.message}` : '';
      options.onError?.(`Could not decode frames from "${assetId}".${detail}`);
    },
  });

  const settle = async (): Promise<void> => {
    while (pending.size > 0) await Promise.all([...pending.values()]);
  };

  return {
    source,
    async prime(requests) {
      if (requests.length === 0) return 0;
      for (const request of requests) source.getFrame(request.assetId, request.sourceTime);
      await settle();
      let missing = 0;
      for (const request of requests) {
        const image = source.getFrame(request.assetId, request.sourceTime);
        if (!image) missing += 1;
      }
      return missing;
    },
    dispose() {
      source.dispose();
      pending.clear();
    },
  };
}
