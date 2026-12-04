import { describe, expect, it, vi } from 'vitest';
import type { ImportedRecordingAsset } from '@/recorder/importRecording';
import type { AssetKind, RecordedAsset } from '@/recorder/types';
import {
  binAssetFromRecording,
  type ImportedRecordingMedia,
  placementAssetFromRecording,
  recordingClipKind,
  recordingImportWarning,
  recordingMediaKind,
} from './recordingImport';
import type { ObjectUrlApi } from './urls';

function recorded(kind: AssetKind, id: string, duration = 12): RecordedAsset {
  return {
    id,
    kind,
    mimeType: kind === 'mic' || kind === 'systemAudio' ? 'audio/webm' : 'video/webm',
    fileName: `${id}.webm`,
    bytes: 4_096,
    duration,
    stored: 'opfs',
  };
}

function importEntry(kind: AssetKind): ImportedRecordingAsset<ImportedRecordingMedia> {
  const asset = recorded(kind, `take-${kind}`);
  return {
    kind,
    recorded: asset,
    media: {
      name: `${kind}.webm`,
      file: new File(['bytes'], `${kind}.webm`, { type: asset.mimeType }),
      metadata: { duration: 9.5, width: 1920, height: 1080 },
    },
  };
}

function objectUrls(): ObjectUrlApi {
  return { createObjectURL: vi.fn(() => 'blob:take'), revokeObjectURL: vi.fn() };
}

describe('recording kind mapping', () => {
  it('routes screen and webcam to video, mic and system audio to audio', () => {
    expect(recordingMediaKind('screen')).toBe('video');
    expect(recordingClipKind('screen')).toBe('screen');
    expect(recordingClipKind('webcam')).toBe('webcam');
    expect(recordingMediaKind('mic')).toBe('audio');
    expect(recordingClipKind('systemAudio')).toBe('audio');
  });
});

describe('recording bin assets', () => {
  it('uses the recorded id and probed duration', () => {
    const asset = binAssetFromRecording(importEntry('screen'), objectUrls());
    expect(asset.id).toBe('take-screen');
    expect(asset.kind).toBe('video');
    expect(asset.duration).toBe(9.5);
    expect(asset.width).toBe(1920);
    expect(asset.url).toBe('blob:take');
  });

  it('falls back to the recorded duration when probing reports zero', () => {
    const entry = importEntry('mic');
    entry.media.metadata.duration = 0;
    expect(binAssetFromRecording(entry, objectUrls()).duration).toBe(12);
  });

  it('keeps the clip kind for placement', () => {
    const placement = placementAssetFromRecording(importEntry('webcam'));
    expect(placement.clipKind).toBe('webcam');
    expect(placement.kind).toBe('video');
    expect(placement.duration).toBe(9.5);
    expect(placement.width).toBe(1920);
  });
});

describe('recordingImportWarning', () => {
  it('names every source that could not be imported', () => {
    const warning = recordingImportWarning({
      missing: [recorded('systemAudio', 'system')],
      failed: [{ kind: 'webcam', recorded: recorded('webcam', 'cam'), error: new Error('x') }],
    });
    expect(warning).toContain('system audio file was missing');
    expect(warning).toContain('camera recording could not be read');
  });

  it('stays silent when everything imported', () => {
    expect(recordingImportWarning({ missing: [], failed: [] })).toBeNull();
  });
});
