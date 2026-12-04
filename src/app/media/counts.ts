import type { MediaAsset, MediaKind } from './types';

export type MediaFilter = 'all' | MediaKind;

export interface MediaCounts extends Record<MediaFilter, number> {
  all: number;
}

/** Counts for the filter tabs; one pass over the library. */
export function mediaCounts(assets: readonly MediaAsset[]): MediaCounts {
  const counts: MediaCounts = { all: assets.length, video: 0, image: 0, audio: 0 };
  for (const asset of assets) counts[asset.kind] += 1;
  return counts;
}

/** The visible subset for a filter tab. */
export function filterMediaAssets(
  assets: readonly MediaAsset[],
  filter: MediaFilter,
): readonly MediaAsset[] {
  return filter === 'all' ? assets : assets.filter((asset) => asset.kind === filter);
}
