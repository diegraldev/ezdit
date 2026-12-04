/**
 * Procedural cursor overlay pass.
 *
 * The cursor is drawn after the composed scene (so camera motion blur never smears it) and before
 * captions/redactions. Every style is an SDF in one fragment shader: a crisp graphite arrow with a
 * bone outline, a soft bone dot, and a hollow bone outline. A click ripple is the same shader in
 * ring mode, so no sprite textures are uploaded and steady-state frames allocate nothing.
 */

import type { CursorStyle } from '@/engine/autoedit/types';
import type { CursorShape } from '@/engine/telemetry/types';
import { createGpuProgram, createQuadBuffer, createQuadVao, type GpuProgram } from './gl';
import { findSceneLayer } from './layout';
import { CURSOR_FRAGMENT, CURSOR_VERTEX } from './shaders';
import type { RenderCursor, Scene, Viewport } from './types';

/** Sprite base size in pixels at 1080p; `CURSOR_APPEARANCE.arrow.size` scales it. */
export const CURSOR_BASE_PX = 27;

const CURSOR_UNIFORMS = [
  'u_center',
  'u_size',
  'u_hotspot',
  'u_resolution',
  'u_blur',
  'u_opacity',
  'u_style',
  'u_shape',
  'u_mode',
  'u_rippleProgress',
] as const;

const STYLE_INDEX: Record<CursorStyle, number> = { precise: 0, soft: 1, outline: 2 };

const SHAPE_INDEX: Record<CursorShape, number> = {
  arrow: 0,
  pointer: 0,
  text: 1,
  crosshair: 2,
  grab: 3,
  grabbing: 3,
  other: 3,
};

export interface CursorMetrics {
  /** Sprite size in device pixels. */
  size: number;
  hotspotX: number;
  hotspotY: number;
  style: number;
  shape: number;
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Resolve the pixel size and hotspot of a style/shape pair. Hotspots are fractions of the sprite
 * so the click point never drifts when the size changes. The soft theme always draws a dot.
 */
export function cursorSpriteMetrics(
  style: CursorStyle,
  shape: CursorShape,
  sizeMultiplier: number,
  canvasWidth: number,
  canvasHeight: number,
): CursorMetrics {
  const shortSide = Math.min(canvasWidth, canvasHeight) || 1080;
  const size = Math.max(6, CURSOR_BASE_PX * (shortSide / 1080) * clamp(sizeMultiplier, 0.2, 4));
  const theme = STYLE_INDEX[style] ?? 0;
  const glyph = theme === 1 ? 3 : (SHAPE_INDEX[shape] ?? 0);
  // The arrow tip sits at the hotspot; centered glyphs use the sprite centre.
  const arrow = glyph === 0;
  return {
    size,
    hotspotX: arrow ? 0.1 : 0.5,
    hotspotY: arrow ? 0.06 : 0.5,
    style: theme,
    shape: glyph,
  };
}

export interface CursorPoint {
  /** Device pixels from the top-left of the canvas. */
  x: number;
  y: number;
}

/**
 * Map a normalized telemetry point to device pixels. With `clipId`, the point is mapped through
 * that visible layer's crop and placed rect (already camera- and padding-transformed); without it,
 * it is normalized project-canvas coordinates before the camera.
 */
export function writeCursorPoint(
  out: CursorPoint,
  scene: Scene,
  viewport: Viewport,
  dpr: number,
  x: number,
  y: number,
  clipId?: string,
): CursorPoint {
  const layer = clipId ? findSceneLayer(scene, clipId) : null;
  let px: number;
  let py: number;
  if (layer) {
    const u = layer.cropX + clamp(x, 0, 1) * layer.cropWidth;
    const v = layer.cropY + clamp(y, 0, 1) * layer.cropHeight;
    px = layer.x + u * layer.width;
    py = layer.y + v * layer.height;
  } else {
    const camera = scene.camera;
    px = scene.width / 2 + (clamp(x, 0, 1) * scene.width - camera.centerX) * camera.scale;
    py = scene.height / 2 + (clamp(y, 0, 1) * scene.height - camera.centerY) * camera.scale;
  }
  out.x = (viewport.offsetX + px * viewport.scale) * dpr;
  out.y = (viewport.offsetY + py * viewport.scale) * dpr;
  return out;
}

export interface CursorPassInput {
  /** Hotspot in device pixels. */
  centerX: number;
  centerY: number;
  /** Device pixels. */
  size: number;
  hotspotX: number;
  hotspotY: number;
  opacity: number;
  style: number;
  shape: number;
  /** Blur offset in device pixels across the full shutter. */
  blurX: number;
  blurY: number;
  rippleActive: boolean;
  rippleX: number;
  rippleY: number;
  rippleProgress: number;
  rippleOpacity: number;
  width: number;
  height: number;
}

/** Owns the cursor program/VAO for the lifetime of a compositor. */
export class CursorPass {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: GpuProgram;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private disposed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.program = createGpuProgram(gl, CURSOR_VERTEX, CURSOR_FRAGMENT, CURSOR_UNIFORMS);
    this.buffer = createQuadBuffer(gl);
    this.vao = createQuadVao(gl, this.buffer, this.program.program);
  }

  draw(input: CursorPassInput): void {
    if (this.disposed) return;
    const gl = this.gl;
    const program = this.program;
    gl.enable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vao);
    gl.uniform2f(program.uniforms.u_resolution ?? null, input.width, input.height);
    gl.uniform1i(program.uniforms.u_style ?? null, input.style);
    gl.uniform1i(program.uniforms.u_shape ?? null, input.shape);

    if (input.rippleActive && input.rippleOpacity > 0.001) {
      const rippleSize = input.size * 2.2;
      gl.uniform1i(program.uniforms.u_mode ?? null, 1);
      gl.uniform2f(program.uniforms.u_center ?? null, input.rippleX, input.rippleY);
      gl.uniform2f(program.uniforms.u_size ?? null, rippleSize, rippleSize);
      gl.uniform2f(program.uniforms.u_hotspot ?? null, 0.5, 0.5);
      gl.uniform2f(program.uniforms.u_blur ?? null, 0, 0);
      gl.uniform1f(program.uniforms.u_opacity ?? null, clamp(input.rippleOpacity, 0, 1));
      gl.uniform1f(program.uniforms.u_rippleProgress ?? null, clamp(input.rippleProgress, 0, 1));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.uniform1i(program.uniforms.u_mode ?? null, 0);
    gl.uniform2f(program.uniforms.u_center ?? null, input.centerX, input.centerY);
    gl.uniform2f(program.uniforms.u_size ?? null, input.size, input.size);
    gl.uniform2f(program.uniforms.u_hotspot ?? null, input.hotspotX, input.hotspotY);
    gl.uniform2f(program.uniforms.u_blur ?? null, input.blurX, input.blurY);
    gl.uniform1f(program.uniforms.u_opacity ?? null, clamp(input.opacity, 0, 1));
    gl.uniform1f(program.uniforms.u_rippleProgress ?? null, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.gl.deleteBuffer(this.buffer);
    this.gl.deleteVertexArray(this.vao);
    this.gl.deleteProgram(this.program.program);
  }
}

/** Reused by the compositor so one frame never allocates a pass input. */
export function createCursorPassInput(): CursorPassInput {
  return {
    centerX: 0,
    centerY: 0,
    size: 27,
    hotspotX: 0.5,
    hotspotY: 0.5,
    opacity: 1,
    style: 0,
    shape: 0,
    blurX: 0,
    blurY: 0,
    rippleActive: false,
    rippleX: 0,
    rippleY: 0,
    rippleProgress: 0,
    rippleOpacity: 0,
    width: 1,
    height: 1,
  };
}

/** Effective click position for a cursor frame, in normalized input coordinates. */
export function cursorRipplePoint(cursor: RenderCursor): { x: number; y: number } | null {
  if (!cursor.rippleActive || !(cursor.rippleOpacity && cursor.rippleOpacity > 0)) return null;
  return { x: cursor.rippleX ?? cursor.x, y: cursor.rippleY ?? cursor.y };
}
