import type { ImportedRecordingAsset, RecordingImportResult } from '@/recorder/importRecording';
import type { AssetKind } from '@/recorder/types';
import type { ClipKind } from '@/state/schema';
import type { PlacementAsset } from './placement';
import { baseName, type MediaAsset, type MediaKind } from './types';
import { browserObjectUrls, createAssetUrls, type ObjectUrlApi } from './urls';

/**
 * Bridge a finished take into the editor: map recorder sources to bin assets and timeline
 * placement. The import itself lives in `src/recorder/importRecording.ts`; this module only
 * adapts the result for the app shell.
 */

const LABELS: Record<AssetKind, string> = {
  screen: 'screen recording',
  webcam: 'camera recording',
  mic: 'microphone recording',
  systemAudio: 'system audio',
};

export function recordingMediaKind(kind: AssetKind): MediaKind {
  return kind === 'mic' || kind === 'systemAudio' ? 'audio' : 'video';
}

export function recordingClipKind(kind: AssetKind): ClipKind {
  return kind === 'screen' || kind === 'webcam' ? kind : 'audio';
}

export function recordingAssetLabel(kind: AssetKind): string {
  return LABELS[kind];
}

/** The engine's registered media plus the file it decoded from, as needed by the bin. */
export interface ImportedRecordingMedia {
  name: string;
  file: File;
  metadata: { duration: number; width: number; height: number };
}

export function binAssetFromRecording(
  entry: ImportedRecordingAsset<ImportedRecordingMedia>,
  api: ObjectUrlApi = browserObjectUrls,
): MediaAsset {
  const { recorded, media } = entry;
  const urls = createAssetUrls(media.file, {}, api);
  const duration = media.metadata.duration > 0 ? media.metadata.duration : recorded.duration;
  return {
    id: recorded.id,
    name: baseName(media.name) || baseName(recorded.fileName) || 'Recording',
    kind: recordingMediaKind(recorded.kind),
    size: recorded.bytes,
    mimeType: recorded.mimeType || media.file.type || 'application/octet-stream',
    url: urls.url,
    ...(urls.thumbnailUrl ? { thumbnailUrl: urls.thumbnailUrl } : {}),
    ...(duration > 0 ? { duration } : {}),
    ...(media.metadata.width > 0 ? { width: media.metadata.width } : {}),
    ...(media.metadata.height > 0 ? { height: media.metadata.height } : {}),
    addedAt: Date.now(),
    source: 'import',
  };
}

export function placementAssetFromRecording(
  entry: ImportedRecordingAsset<ImportedRecordingMedia>,
): PlacementAsset {
  const { recorded, media } = entry;
  return {
    id: recorded.id,
    name: baseName(media.name) || baseName(recorded.fileName) || 'Recording',
    kind: recordingMediaKind(recorded.kind),
    clipKind: recordingClipKind(recorded.kind),
    duration: media.metadata.duration > 0 ? media.metadata.duration : recorded.duration,
    ...(media.metadata.width > 0 ? { width: media.metadata.width } : {}),
    ...(media.metadata.height > 0 ? { height: media.metadata.height } : {}),
  };
}

/** One readable line naming what could not be imported, or `null` when everything worked. */
export function recordingImportWarning(
  result: Pick<RecordingImportResult<unknown>, 'missing' | 'failed'>,
): string | null {
  const problems: string[] = [];
  for (const asset of result.missing) problems.push(`the ${LABELS[asset.kind]} file was missing`);
  for (const entry of result.failed) problems.push(`the ${LABELS[entry.kind]} could not be read`);
  if (problems.length === 0) return null;
  return `${problems.join('; ')}. The rest of the take is on the timeline.`;
}
