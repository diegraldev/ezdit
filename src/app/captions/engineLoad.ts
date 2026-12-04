import { ensureMediaAsset, getMediaEngine } from '@/app/media/engine';
import type { MixdownLoader } from '@/engine/audio/chunks';

/**
 * Resolve timeline media ids through the one shared engine, hydrating OPFS
 * bytes when this session has not seen the clip yet. Returns `null` for assets
 * without audio instead of failing the whole transcription.
 */
export const engineAudioLoader: MixdownLoader = async (assetId, start, end, options) => {
  const asset = await ensureMediaAsset(assetId);
  if (!asset) return null;
  const engine = await getMediaEngine();
  try {
    return await engine.decodeAudio(assetId, {
      start,
      end,
      ...(options?.signal ? { signal: options.signal } : {}),
    });
  } catch {
    return null;
  }
};
