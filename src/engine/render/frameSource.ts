import type { FrameSource } from './types';

export type FrameProvider = TexImageSource | ((sourceTime: number) => TexImageSource | null);

/**
 * Build a frame source from a plain map. Image textures use the value as-is;
 * functions receive the source time so video can loop or seek.
 */
export function createFrameSource(frames: Record<string, FrameProvider>): FrameSource {
  return {
    getFrame(assetId, sourceTime) {
      const frame = frames[assetId];
      if (!frame) return null;
      return typeof frame === 'function' ? frame(sourceTime) : frame;
    },
  };
}

export const EMPTY_FRAME_SOURCE: FrameSource = {
  getFrame: () => null,
};
