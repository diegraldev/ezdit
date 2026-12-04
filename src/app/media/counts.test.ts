import { describe, expect, it } from 'vitest';
import { filterMediaAssets, mediaCounts } from './counts';
import type { MediaAsset } from './types';

function asset(id: string, kind: MediaAsset['kind']): MediaAsset {
  return {
    id,
    name: id,
    kind,
    size: 1,
    mimeType: `${kind}/test`,
    url: `blob:${id}`,
    addedAt: 0,
    source: 'import',
  };
}

const assets = [asset('a', 'video'), asset('b', 'video'), asset('c', 'image'), asset('d', 'audio')];

describe('mediaCounts', () => {
  it('counts every kind and the total', () => {
    expect(mediaCounts(assets)).toEqual({ all: 4, video: 2, image: 1, audio: 1 });
  });

  it('handles an empty library', () => {
    expect(mediaCounts([])).toEqual({ all: 0, video: 0, image: 0, audio: 0 });
  });
});

describe('filterMediaAssets', () => {
  it('returns the same list for all and narrows by kind', () => {
    expect(filterMediaAssets(assets, 'all')).toBe(assets);
    expect(filterMediaAssets(assets, 'image').map((item) => item.id)).toEqual(['c']);
    expect(filterMediaAssets(assets, 'audio').map((item) => item.id)).toEqual(['d']);
  });
});
