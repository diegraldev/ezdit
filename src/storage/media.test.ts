import { describe, expect, it } from 'vitest';
import { mediaFileFromRecord } from './media';
import type { MediaAsset as StoredMediaAsset } from './mediaTypes';

const record: StoredMediaAsset = {
  id: 'take-1',
  name: 'Screen recording',
  mimeType: 'video/webm',
  size: 12,
  createdAt: '2026-02-01T10:00:00.000Z',
};

describe('mediaFileFromRecord', () => {
  it('restores the MIME type that OPFS drops from File objects', () => {
    // OPFS hands back a File with an empty type; the registry is the source of truth.
    const blob = new File(['bytes'], 'take-1', { type: '' });
    const file = mediaFileFromRecord(blob, record);
    expect(file.type).toBe('video/webm');
    expect(file.name).toBe('Screen recording');
  });

  it('keeps the blob type and name when the registry has no record', () => {
    const blob = new File(['bytes'], 'clip.mp4', { type: 'video/mp4' });
    const file = mediaFileFromRecord(blob, null, 'fallback');
    expect(file.type).toBe('video/mp4');
    expect(file.name).toBe('clip.mp4');
  });

  it('falls back to a generic type for unknown bytes', () => {
    const file = mediaFileFromRecord(new Blob(['bytes']), null, 'asset-id');
    expect(file.type).toBe('application/octet-stream');
    expect(file.name).toBe('asset-id');
  });
});
