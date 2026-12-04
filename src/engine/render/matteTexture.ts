import { required } from './gl';
import type { MatteFrame } from './types';

export interface MatteTextureEntry {
  texture: WebGLTexture;
  width: number;
  height: number;
  frame: MatteFrame;
}

/**
 * One R8 alpha texture per webcam clip. The pipeline hands out a new MatteFrame
 * object per sampled timestamp, so object identity is the upload signal: a
 * still playhead never re-uploads.
 */
export class MatteTextureCache {
  private readonly entries = new Map<string, MatteTextureEntry>();

  constructor(private readonly gl: WebGL2RenderingContext) {}

  get(clipId: string): MatteTextureEntry | undefined {
    return this.entries.get(clipId);
  }

  ensure(clipId: string, frame: MatteFrame): MatteTextureEntry {
    const existing = this.entries.get(clipId);
    if (existing && existing.frame === frame) return existing;

    const gl = this.gl;
    let entry = existing;
    if (!entry) {
      const texture = required(gl.createTexture(), 'Unable to create a matte texture');
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      entry = { texture, width: 1, height: 1, frame };
      this.entries.set(clipId, entry);
    }

    const width = Math.max(1, Math.floor(frame.width));
    const height = Math.max(1, Math.floor(frame.height));
    // R8 rows are tightly packed; the default 4-byte alignment would corrupt
    // widths that are not a multiple of four.
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, width, height, 0, gl.RED, gl.UNSIGNED_BYTE, frame.alpha);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    entry.width = width;
    entry.height = height;
    entry.frame = frame;
    return entry;
  }

  dispose(): void {
    for (const entry of this.entries.values()) {
      this.gl.deleteTexture(entry.texture);
    }
    this.entries.clear();
  }
}
