import type { MediaEngine } from './mediaEngine';
import type { MediaAsset } from './types';

/**
 * The editor's single media engine.
 *
 * Preview, timeline thumbnails, export and recording import all decode through the same
 * instance so a frame cache, decoder and worker are shared instead of duplicated. Mediabunny is
 * heavy, so the engine (and its chunk) loads on the first request and stays alive for the
 * session; callers must never dispose it.
 */

let enginePromise: Promise<MediaEngine> | null = null;

export function getMediaEngine(): Promise<MediaEngine> {
  enginePromise ??= import('./mediaEngine')
    .then(({ MediaEngine }) => new MediaEngine())
    .catch((error: unknown) => {
      // A failed chunk load must not poison the session: retry on the next call.
      enginePromise = null;
      throw error;
    });
  return enginePromise;
}

const pendingAssets = new Map<string, Promise<MediaAsset | null>>();

async function hydrateAsset(mediaId: string): Promise<MediaAsset | null> {
  const engine = await getMediaEngine();
  try {
    return engine.getAsset(mediaId);
  } catch {
    // Not registered in this session yet; read the bytes back from OPFS.
  }
  const { getMediaFile } = await import('@/storage/media');
  const file = await getMediaFile(mediaId);
  if (!file) return null;
  return engine.importFile(file, { id: mediaId });
}

/**
 * Resolve a `clip.mediaId` to a registered engine asset, importing the OPFS bytes with the same
 * id when the session has not seen it yet. In-flight requests are shared and failures are not
 * cached, so a missing take can be imported later and resolve on the next call.
 */
export function ensureMediaAsset(mediaId: string): Promise<MediaAsset | null> {
  const existing = pendingAssets.get(mediaId);
  if (existing) return existing;

  const promise = hydrateAsset(mediaId).catch(() => null);
  pendingAssets.set(mediaId, promise);
  void promise.then((asset) => {
    if (!asset) pendingAssets.delete(mediaId);
  });
  return promise;
}

/** Forget a hydrated asset so deleting and re-importing the same id starts clean. */
export function forgetMediaAsset(mediaId: string): void {
  pendingAssets.delete(mediaId);
}
