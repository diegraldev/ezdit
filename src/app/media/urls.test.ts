import { describe, expect, it, vi } from 'vitest';
import type { MediaAsset as StoredMediaAsset } from '@/storage/mediaTypes';
import type { MediaAsset } from './types';
import { createAssetUrls, mediaAssetFromStored, mergeMediaAssets, releaseAssetUrls } from './urls';

function api() {
  let sequence = 0;
  return {
    createObjectURL: vi.fn((_blob: Blob) => `blob:test-${++sequence}`),
    revokeObjectURL: vi.fn((_url: string) => undefined),
  };
}

function asset(overrides: Partial<MediaAsset> = {}): MediaAsset {
  return {
    id: 'a',
    name: 'Take',
    kind: 'video',
    size: 1024,
    mimeType: 'video/webm',
    url: 'blob:a',
    addedAt: 1,
    source: 'import',
    ...overrides,
  };
}

describe('createAssetUrls', () => {
  it('reuses a separate URL for the thumbnail blob', () => {
    const objectUrls = api();
    const urls = createAssetUrls(
      new Blob(['media']),
      { thumbnail: new Blob(['thumb']) },
      objectUrls,
    );
    expect(urls.url).toBe('blob:test-1');
    expect(urls.thumbnailUrl).toBe('blob:test-2');
    expect(urls.thumbnailUrl).not.toBe(urls.url);
  });
});

describe('releaseAssetUrls', () => {
  it('revokes the source and thumbnail once', () => {
    const objectUrls = api();
    releaseAssetUrls(asset({ url: 'blob:one', thumbnailUrl: 'blob:two' }), objectUrls);
    expect(objectUrls.revokeObjectURL.mock.calls).toEqual([['blob:one'], ['blob:two']]);
  });

  it('does not revoke a shared image URL twice', () => {
    const objectUrls = api();
    releaseAssetUrls(
      asset({ kind: 'image', url: 'blob:same', thumbnailUrl: 'blob:same' }),
      objectUrls,
    );
    expect(objectUrls.revokeObjectURL).toHaveBeenCalledTimes(1);
  });
});

describe('mergeMediaAssets', () => {
  it('dedupes by id, lets incoming win and sorts newest first', () => {
    const merged = mergeMediaAssets(
      [asset({ id: 'a', addedAt: 1, name: 'old' }), asset({ id: 'b', addedAt: 2 })],
      [asset({ id: 'a', addedAt: 3, name: 'new' }), asset({ id: 'c', addedAt: 4 })],
    );
    expect(merged.map((item) => item.id)).toEqual(['c', 'a', 'b']);
    expect(merged.find((item) => item.id === 'a')?.name).toBe('new');
  });
});

describe('mediaAssetFromStored', () => {
  const stored: StoredMediaAsset = {
    id: 'take-1',
    name: 'Screen recording',
    mimeType: 'video/webm',
    size: 2048,
    createdAt: '2026-02-01T10:00:00.000Z',
    duration: 14.5,
    source: 'recording',
  };

  it('rebuilds a bin asset from the registry and bytes', () => {
    const objectUrls = api();
    const rebuilt = mediaAssetFromStored(
      stored,
      new File(['bytes'], 'take.webm', { type: 'video/webm' }),
      objectUrls,
    );
    expect(rebuilt?.id).toBe('take-1');
    expect(rebuilt?.kind).toBe('video');
    expect(rebuilt?.duration).toBe(14.5);
    expect(rebuilt?.url).toBe('blob:test-1');
    expect(rebuilt?.addedAt).toBe(Date.parse(stored.createdAt));
  });

  it('falls back to the extension when the MIME type is missing', () => {
    const rebuilt = mediaAssetFromStored(
      { ...stored, mimeType: '', name: 'voice.m4a' },
      new File(['bytes'], 'voice.m4a'),
      api(),
    );
    expect(rebuilt?.kind).toBe('audio');
  });

  it('skips files that are not media', () => {
    expect(
      mediaAssetFromStored(
        { ...stored, name: 'notes.pdf', mimeType: 'application/pdf' },
        new File(['bytes'], 'notes.pdf', { type: 'application/pdf' }),
        api(),
      ),
    ).toBeNull();
  });
});
