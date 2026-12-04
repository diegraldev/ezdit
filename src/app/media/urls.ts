import type { MediaAsset as StoredMediaAsset } from '@/storage/mediaTypes';
import { baseName, type MediaAsset, mediaKindFor } from './types';

/**
 * Object URL lifecycle helpers. URLs are created once per asset and revoked when the asset
 * leaves the bin; thumbnail URLs that equal the source URL must not be revoked twice.
 */

export interface ObjectUrlApi {
  createObjectURL(blob: Blob): string;
  revokeObjectURL(url: string): void;
}

export const browserObjectUrls: ObjectUrlApi = {
  createObjectURL: (blob) => URL.createObjectURL(blob),
  revokeObjectURL: (url) => URL.revokeObjectURL(url),
};

/** Create the playback URL for an asset; images reuse it as their thumbnail. */
export function createAssetUrls(
  file: Blob,
  options: { thumbnail?: Blob | null } = {},
  api: ObjectUrlApi = browserObjectUrls,
): { url: string; thumbnailUrl?: string } {
  const url = api.createObjectURL(file);
  const thumbnail = options.thumbnail;
  if (!thumbnail) return { url };
  return { url, thumbnailUrl: api.createObjectURL(thumbnail) };
}

/** Revoke every URL the asset owns. Safe to call more than once. */
export function releaseAssetUrls(
  asset: Pick<MediaAsset, 'url' | 'thumbnailUrl'>,
  api: ObjectUrlApi = browserObjectUrls,
): void {
  if (asset.url) api.revokeObjectURL(asset.url);
  if (asset.thumbnailUrl && asset.thumbnailUrl !== asset.url) {
    api.revokeObjectURL(asset.thumbnailUrl);
  }
}

/** Merge assets by id, newest first; incoming assets win over already-present ones. */
export function mergeMediaAssets(current: MediaAsset[], incoming: MediaAsset[]): MediaAsset[] {
  const byId = new Map<string, MediaAsset>();
  for (const asset of current) byId.set(asset.id, asset);
  for (const asset of incoming) byId.set(asset.id, asset);
  return [...byId.values()].sort((a, b) => b.addedAt - a.addedAt);
}

function parsedTime(iso: string): number {
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

/**
 * Rebuild a bin asset from the OPFS/IndexedDB registry after a reload. Bytes are passed in as a
 * `File`; the object URL is created here so ownership stays with the media library.
 */
export function mediaAssetFromStored(
  stored: StoredMediaAsset,
  file: File,
  api: ObjectUrlApi = browserObjectUrls,
): MediaAsset | null {
  const name = stored.name || file.name || 'Recording';
  const mimeType = stored.mimeType || file.type || 'application/octet-stream';
  const kind = mediaKindFor({ type: mimeType, name });
  if (!kind) return null;
  const { url, thumbnailUrl } = createAssetUrls(
    file,
    kind === 'image' ? { thumbnail: file } : {},
    api,
  );
  return {
    id: stored.id,
    name: baseName(name) || name,
    kind,
    size: stored.size,
    mimeType,
    url,
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
    ...(stored.duration !== undefined && Number.isFinite(stored.duration)
      ? { duration: Math.max(0, stored.duration) }
      : {}),
    addedAt: parsedTime(stored.createdAt),
    source: 'import',
  };
}
