import { getDatabase } from './db';
import { StorageError, toStorageError } from './errors';
import type { MediaAsset, MediaChunk, MediaWriteOptions } from './mediaTypes';
import { createOpfsWriter, deleteMediaFile, readMediaFile, saveMediaFile } from './opfs';

function safeName(blob: Blob, name?: string): string {
  const trimmed = name?.trim();
  if (trimmed) return trimmed;
  return blob.type.startsWith('video/')
    ? 'Untitled video'
    : blob.type.startsWith('audio/')
      ? 'Untitled audio'
      : 'Untitled media';
}

function chunkSize(chunk: MediaChunk): number {
  if (chunk instanceof Blob) return chunk.size;
  if (chunk instanceof ArrayBuffer) return chunk.byteLength;
  return chunk.byteLength;
}

function buildAsset(id: string, options: MediaWriteOptions, size: number): MediaAsset {
  const asset: MediaAsset = {
    id,
    name: options.name?.trim() || 'Recording',
    mimeType: options.mimeType || 'application/octet-stream',
    size,
    createdAt: new Date().toISOString(),
  };
  if (options.duration !== undefined) asset.duration = Math.max(0, options.duration);
  if (options.source) asset.source = options.source;
  if (options.telemetryId) asset.telemetryId = options.telemetryId;
  return asset;
}

async function putAssetRecord(asset: MediaAsset): Promise<MediaAsset> {
  try {
    await (await getDatabase()).put('media', asset);
    return asset;
  } catch (error) {
    throw toStorageError(error, 'Could not add this media to the library.');
  }
}

/**
 * Write a complete blob to OPFS and register it. The returned asset is what clips reference
 * through `mediaId`.
 */
export async function putMediaAsset(
  blob: Blob,
  options: MediaWriteOptions & { id?: string } = {},
): Promise<MediaAsset> {
  const id = options.id?.trim() || crypto.randomUUID();
  const saved = await saveMediaFile(id, blob);
  if (!saved) {
    throw new StorageError(
      'This browser does not support local media storage. Use Chrome, Edge or Firefox.',
    );
  }

  const asset = buildAsset(id, options, blob.size);
  asset.mimeType = options.mimeType || blob.type || 'application/octet-stream';
  asset.name = safeName(blob, options.name);
  try {
    return await putAssetRecord(asset);
  } catch (error) {
    await deleteMediaFile(id);
    throw error;
  }
}

export async function getMediaBlob(id: string): Promise<File | null> {
  return readMediaFile(id);
}

/**
 * Restore the bytes with the registry's name and MIME type. OPFS files come back without a
 * `type`, so handing them straight to the decoder would make image/video/audio sniffing fail.
 */
export function mediaFileFromRecord(
  blob: Blob,
  record: MediaAsset | null,
  fallbackName = 'media',
): File {
  const mimeType = record?.mimeType?.trim() || blob.type || 'application/octet-stream';
  const name = record?.name?.trim() || (blob instanceof File ? blob.name : '') || fallbackName;
  const parsed = record ? Date.parse(record.createdAt) : Number.NaN;
  const lastModified = Number.isFinite(parsed) ? parsed : Date.now();
  return new File([blob], name, { type: mimeType, lastModified });
}

/** Read a stored asset's bytes as a decodable `File` (name + MIME type restored). */
export async function getMediaFile(id: string): Promise<File | null> {
  const blob = await readMediaFile(id);
  if (!blob) return null;
  const record = await getMediaAsset(id);
  return mediaFileFromRecord(blob, record, id);
}

export async function getMediaAsset(id: string): Promise<MediaAsset | null> {
  try {
    return (await (await getDatabase()).get('media', id)) ?? null;
  } catch {
    return null;
  }
}

export async function listMediaAssets(): Promise<MediaAsset[]> {
  try {
    const assets = await (await getDatabase()).getAll('media');
    return assets.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch (error) {
    throw toStorageError(error, 'Could not read the media library.');
  }
}

/**
 * Patch metadata for an existing asset without rewriting its bytes. Used when a recording's
 * duration is known only after the media engine probes it.
 */
export async function updateMediaAsset(
  id: string,
  patch: Partial<Pick<MediaAsset, 'name' | 'duration' | 'source' | 'telemetryId'>>,
): Promise<MediaAsset | null> {
  try {
    const database = await getDatabase();
    const existing = await database.get('media', id);
    if (!existing) return null;
    const next: MediaAsset = { ...existing, ...patch };
    await database.put('media', next);
    return next;
  } catch (error) {
    throw toStorageError(error, 'Could not update this media in the library.');
  }
}

/** Delete bytes and metadata. Thumbnails and clips referencing the id are left to their owners. */
export async function deleteMediaAsset(id: string): Promise<void> {
  await deleteMediaFile(id);
  try {
    await (await getDatabase()).delete('media', id);
  } catch (error) {
    throw toStorageError(error, 'Could not remove this media from the library.');
  }
}

export interface MediaWriter {
  readonly id: string;
  write(chunk: MediaChunk): Promise<void>;
  /** Flush, register metadata, and return the asset. */
  close(): Promise<MediaAsset>;
  /** Discard the partial recording. */
  abort(): Promise<void>;
}

/**
 * Start a streaming write for a recording. Chunks are appended to OPFS as they arrive, so a
 * long take never has to fit in memory; quota failures reject with a readable `StorageError`.
 */
export async function createMediaWriter(
  id: string,
  options: MediaWriteOptions = {},
): Promise<MediaWriter> {
  const writer = await createOpfsWriter(id);
  let written = 0;
  let finished = false;

  return {
    id,
    async write(chunk) {
      if (finished) throw new Error('This media writer is already closed.');
      written += chunkSize(chunk);
      await writer.write(chunk);
    },
    async close() {
      if (finished) {
        throw new Error('This media writer is already closed.');
      }
      finished = true;
      await writer.close();
      const file = await readMediaFile(id);
      const asset = buildAsset(id, options, file?.size ?? written);
      asset.mimeType = options.mimeType || file?.type || 'application/octet-stream';
      asset.name = options.name?.trim() || 'Recording';
      return putAssetRecord(asset);
    },
    async abort() {
      if (finished) return;
      finished = true;
      await writer.abort();
    },
  };
}

export interface StorageEstimate {
  usage: number;
  quota: number;
  /** 0..1, or null when the browser does not report a quota. */
  ratio: number | null;
}

/** Space used by this origin, for the storage warning surface. */
export async function mediaStorageEstimate(): Promise<StorageEstimate | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const estimate = await navigator.storage.estimate();
    const usage = estimate.usage ?? 0;
    const quota = estimate.quota ?? 0;
    return { usage, quota, ratio: quota > 0 ? usage / quota : null };
  } catch {
    return null;
  }
}
