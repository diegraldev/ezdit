import { getMediaBlob } from '@/storage/media';
import { extensionForMime } from './mime';
import type { AssetKind, RecordedAsset, RecordingResult } from './types';

/** The subset of `RecordingResult` needed to import a finished take. */
export type RecordedSources = Pick<RecordingResult, 'screen' | 'webcam' | 'mic' | 'systemAudio'>;

/** The import surface `MediaEngine` exposes (`src/engine/media`). Kept structural so tests and
 * other registries can implement it without pulling mediabunny into the recorder bundle. */
export interface RecordingMediaImporter<T = unknown> {
  importFile(file: File, options?: { id?: string }): Promise<T>;
}

export interface ImportedRecordingAsset<T> {
  kind: AssetKind;
  recorded: RecordedAsset;
  media: T;
}

export interface FailedRecordingAsset {
  kind: AssetKind;
  recorded: RecordedAsset;
  error: unknown;
}

export interface RecordingImportResult<T> {
  /** Assets registered with the media engine, in screen → webcam → mic → system-audio order. */
  imported: ImportedRecordingAsset<T>[];
  /** Assets whose bytes are no longer in OPFS (for example a memory-only fallback). */
  missing: RecordedAsset[];
  /** Assets that reached the importer but could not be probed or registered. */
  failed: FailedRecordingAsset[];
}

const LABELS: Record<AssetKind, string> = {
  screen: 'Screen recording',
  webcam: 'Camera recording',
  mic: 'Microphone recording',
  systemAudio: 'System audio recording',
};

const ORDER = ['screen', 'webcam', 'mic', 'systemAudio'] as const;

function fileNameFor(asset: RecordedAsset): string {
  return `${LABELS[asset.kind]}.${extensionForMime(asset.mimeType)}`;
}

/**
 * Read one recorded asset back from OPFS as a `File`. Memory-only fallbacks (OPFS unavailable) are
 * materialized from their object URL; callers should revoke that URL after importing.
 */
export async function loadRecordedFile(asset: RecordedAsset): Promise<File | null> {
  if (asset.stored === 'opfs') {
    const stored = await getMediaBlob(asset.id);
    if (!stored) return null;
    return new File([stored], fileNameFor(asset), {
      type: asset.mimeType || stored.type,
      lastModified: Date.now(),
    });
  }

  if (!asset.url) return null;
  try {
    const response = await fetch(asset.url);
    const blob = await response.blob();
    return new File([blob], fileNameFor(asset), {
      type: asset.mimeType || blob.type,
      lastModified: Date.now(),
    });
  } catch {
    return null;
  }
}

/**
 * Register a finished take with the WS-2 media engine (`MediaEngine.importFile`). The recorder
 * already writes each source to OPFS and registers it in the storage media library; this step
 * probes the file and adds it to the editor-session registry so clips can use `mediaId = asset.id`.
 *
 * Call it after `RecordingResult` resolves. Nothing is copied into memory by mediabunny: it keeps
 * the `File` and reads ranges on demand. Failures are reported per asset so a broken webcam file
 * does not discard a usable screen recording.
 */
export async function importRecordingAssets<T>(
  sources: RecordedSources,
  importer: RecordingMediaImporter<T>,
  loadFile: (asset: RecordedAsset) => Promise<File | null> = loadRecordedFile,
): Promise<RecordingImportResult<T>> {
  const imported: ImportedRecordingAsset<T>[] = [];
  const missing: RecordedAsset[] = [];
  const failed: FailedRecordingAsset[] = [];

  for (const key of ORDER) {
    const recorded = sources[key];
    if (!recorded) continue;

    let file: File | null = null;
    try {
      file = await loadFile(recorded);
    } catch {
      file = null;
    }
    if (!file) {
      missing.push(recorded);
      continue;
    }

    try {
      const media = await importer.importFile(file, { id: recorded.id });
      imported.push({ kind: recorded.kind, recorded, media });
    } catch (error) {
      failed.push({ kind: recorded.kind, recorded, error });
    }
  }

  return { imported, missing, failed };
}
