import { required } from './gl';
import type { FrameSource } from './types';

export interface TextureEntry {
  texture: WebGLTexture;
  width: number;
  height: number;
  source: TexImageSource | null;
  time: number;
  key: string | number | undefined;
}

interface SourceSize {
  displayWidth?: number;
  displayHeight?: number;
  videoWidth?: number;
  videoHeight?: number;
  width?: number;
  height?: number;
}

function readSourceSize(
  source: TexImageSource,
  width: { value: number },
  height: { value: number },
): void {
  const candidate = source as unknown as SourceSize;
  width.value = candidate.displayWidth ?? candidate.videoWidth ?? candidate.width ?? 1;
  height.value = candidate.displayHeight ?? candidate.videoHeight ?? candidate.height ?? 1;
}

/**
 * One GPU texture per asset. A frame is uploaded only when the frame source
 * reports a new identity (or returns a different object for a different time),
 * which keeps scrubbing and 60 fps playback free of redundant uploads.
 */
export class TextureCache {
  private readonly entries = new Map<string, TextureEntry>();
  private readonly sizeWidth = { value: 1 };
  private readonly sizeHeight = { value: 1 };

  constructor(private readonly gl: WebGL2RenderingContext) {}

  get(assetId: string): TextureEntry | undefined {
    return this.entries.get(assetId);
  }

  ensure(assetId: string, frameSource: FrameSource, time: number): TextureEntry | null {
    const source = frameSource.getFrame(assetId, time);
    const existing = this.entries.get(assetId);
    if (!source) return existing ?? null;

    let entry = existing;
    if (!entry) {
      const texture = required(this.gl.createTexture(), 'Unable to create texture');
      this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MIN_FILTER, this.gl.LINEAR);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_MAG_FILTER, this.gl.LINEAR);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_S, this.gl.CLAMP_TO_EDGE);
      this.gl.texParameteri(this.gl.TEXTURE_2D, this.gl.TEXTURE_WRAP_T, this.gl.CLAMP_TO_EDGE);
      entry = {
        texture,
        width: 1,
        height: 1,
        source: null,
        time: Number.NaN,
        key: undefined,
      };
      this.entries.set(assetId, entry);
    }

    const key = frameSource.frameKey?.(assetId, time);
    // Without an explicit frame key, object identity is the frame identity:
    // decoders hand out a fresh VideoFrame/ImageBitmap per decoded frame.
    const unchanged = key !== undefined ? entry.key === key : entry.source === source;

    if (!unchanged) {
      const gl = this.gl;
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      readSourceSize(source, this.sizeWidth, this.sizeHeight);
      entry.width = Math.max(1, this.sizeWidth.value);
      entry.height = Math.max(1, this.sizeHeight.value);
      entry.source = source;
      entry.time = time;
      entry.key = key;
    }

    return entry;
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      this.gl.deleteTexture(entry.texture);
    }
    this.entries.clear();
  }
}
