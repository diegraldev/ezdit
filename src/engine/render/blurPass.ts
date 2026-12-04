import type { BlurBounds } from '@/engine/effects/blur';
import {
  bindTarget,
  createGpuProgram,
  createQuadBuffer,
  createQuadVao,
  createTarget,
  deleteTarget,
  type GpuProgram,
  type RenderTarget,
} from './gl';
import {
  BLUR_CAPTURE_FRAGMENT,
  BLUR_COMPOSITE_FRAGMENT,
  FRAMEBUFFER_VERTEX,
  SEPARABLE_BLUR_FRAGMENT,
} from './shaders';

/** Fixed scratch texture size; only the active sub-rect is ever rendered. */
const TARGET_SIZE = 512;
/** Blur sigma, as a fraction of the block's short side, at full strength. */
const MAX_SIGMA_FRACTION = 0.18;

const CAPTURE_UNIFORMS = ['u_texture', 'u_uvRect'] as const;
const BLUR_UNIFORMS = ['u_texture', 'u_step', 'u_uvScale', 'u_uvMax'] as const;
const COMPOSITE_UNIFORMS = [
  'u_texture',
  'u_resolution',
  'u_aabb',
  'u_uvScale',
  'u_uvMax',
  'u_block',
  'u_block2',
] as const;

export interface BlurPassInput {
  /** Scene texture (already presented or about to be presented). */
  source: WebGLTexture;
  /** Capture AABB in device pixels, top-left origin, unclipped. */
  bounds: BlurBounds;
  /** Block centre in device pixels, top-left origin. */
  centerX: number;
  centerY: number;
  halfWidth: number;
  halfHeight: number;
  /** Radians. */
  rotation: number;
  /** Device pixels. */
  feather: number;
  /** Device pixels. */
  radius: number;
  /** 0..1. */
  strength: number;
  /** 0..1 fade envelope. */
  opacity: number;
  /** Output size in device pixels. */
  width: number;
  height: number;
  /** AABB intersected with the output, top-left origin. */
  clip: BlurBounds;
}

/**
 * A localized, two-pass separable blur for timeline redaction blocks. It
 * captures only the block's AABB into a small scratch target, runs one
 * horizontal and one vertical 9-tap Gaussian, then composites the result
 * through the rounded, feathered mask. No full-resolution passes, no
 * per-frame allocations, and the same code runs in preview and export.
 */
export class BlurPass {
  private readonly gl: WebGL2RenderingContext;
  private readonly capture: GpuProgram;
  private readonly blur: GpuProgram;
  private readonly composite: GpuProgram;
  private readonly buffer: WebGLBuffer;
  private readonly captureVao: WebGLVertexArrayObject;
  private readonly blurVao: WebGLVertexArrayObject;
  private readonly compositeVao: WebGLVertexArrayObject;
  private readonly targets: [RenderTarget, RenderTarget];
  private disposed = false;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.capture = createGpuProgram(
      gl,
      FRAMEBUFFER_VERTEX,
      BLUR_CAPTURE_FRAGMENT,
      CAPTURE_UNIFORMS,
    );
    this.blur = createGpuProgram(gl, FRAMEBUFFER_VERTEX, SEPARABLE_BLUR_FRAGMENT, BLUR_UNIFORMS);
    this.composite = createGpuProgram(
      gl,
      FRAMEBUFFER_VERTEX,
      BLUR_COMPOSITE_FRAGMENT,
      COMPOSITE_UNIFORMS,
    );
    this.buffer = createQuadBuffer(gl);
    this.captureVao = createQuadVao(gl, this.buffer, this.capture.program);
    this.blurVao = createQuadVao(gl, this.buffer, this.blur.program);
    this.compositeVao = createQuadVao(gl, this.buffer, this.composite.program);
    this.targets = [
      createTarget(gl, TARGET_SIZE, TARGET_SIZE),
      createTarget(gl, TARGET_SIZE, TARGET_SIZE),
    ];
  }

  private bindTexture(
    unit: number,
    location: WebGLUniformLocation | null,
    texture: WebGLTexture,
  ): void {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.uniform1i(location, unit);
  }

  /** Draw one block over the current framebuffer. */
  draw(input: BlurPassInput): void {
    if (this.disposed) return;
    const { width, height, bounds, clip } = input;
    if (width < 2 || height < 2) return;
    if (bounds.width < 1 || bounds.height < 1) return;

    const shortSide = Math.min(input.halfWidth, input.halfHeight) * 2;
    const sigma = Math.max(0.6, input.strength * shortSide * MAX_SIGMA_FRACTION);
    const downscale = Math.max(1, sigma / 2.5);
    const targetWidth = Math.max(8, Math.min(TARGET_SIZE, Math.ceil(bounds.width / downscale)));
    const targetHeight = Math.max(8, Math.min(TARGET_SIZE, Math.ceil(bounds.height / downscale)));
    const uvScaleX = targetWidth / TARGET_SIZE;
    const uvScaleY = targetHeight / TARGET_SIZE;
    const uvMaxX = (targetWidth - 0.5) / TARGET_SIZE;
    const uvMaxY = (targetHeight - 0.5) / TARGET_SIZE;
    const scaleX = bounds.width / targetWidth;
    const scaleY = bounds.height / targetHeight;
    const stepX = Math.min(targetWidth / 6, Math.max(0.5, sigma / scaleX / 2)) / TARGET_SIZE;
    const stepY = Math.min(targetHeight / 6, Math.max(0.5, sigma / scaleY / 2)) / TARGET_SIZE;

    const gl = this.gl;
    const [targetA, targetB] = this.targets;
    const uvX = bounds.x / width;
    const uvY = (height - bounds.y - bounds.height) / height;
    const uvWidth = bounds.width / width;
    const uvHeight = bounds.height / height;

    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);

    bindTarget(gl, targetA, width, height);
    gl.viewport(0, 0, targetWidth, targetHeight);
    gl.useProgram(this.capture.program);
    gl.bindVertexArray(this.captureVao);
    this.bindTexture(0, this.capture.uniforms.u_texture ?? null, input.source);
    gl.uniform4f(this.capture.uniforms.u_uvRect ?? null, uvX, uvY, uvWidth, uvHeight);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    bindTarget(gl, targetB, width, height);
    gl.viewport(0, 0, targetWidth, targetHeight);
    gl.useProgram(this.blur.program);
    gl.bindVertexArray(this.blurVao);
    this.bindTexture(0, this.blur.uniforms.u_texture ?? null, targetA.texture);
    gl.uniform2f(this.blur.uniforms.u_step ?? null, stepX, 0);
    gl.uniform2f(this.blur.uniforms.u_uvScale ?? null, uvScaleX, uvScaleY);
    gl.uniform2f(this.blur.uniforms.u_uvMax ?? null, uvMaxX, uvMaxY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    bindTarget(gl, targetA, width, height);
    gl.viewport(0, 0, targetWidth, targetHeight);
    this.bindTexture(0, this.blur.uniforms.u_texture ?? null, targetB.texture);
    gl.uniform2f(this.blur.uniforms.u_step ?? null, 0, stepY);
    gl.uniform2f(this.blur.uniforms.u_uvScale ?? null, uvScaleX, uvScaleY);
    gl.uniform2f(this.blur.uniforms.u_uvMax ?? null, uvMaxX, uvMaxY);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

    const scissorX = Math.max(0, Math.floor(clip.x));
    const scissorY = Math.max(0, Math.floor(clip.y));
    const scissorWidth = Math.min(width, Math.ceil(clip.x + clip.width)) - scissorX;
    const scissorHeight = Math.min(height, Math.ceil(clip.y + clip.height)) - scissorY;
    bindTarget(gl, null, width, height);
    if (scissorWidth <= 0 || scissorHeight <= 0) {
      gl.enable(gl.BLEND);
      return;
    }

    gl.enable(gl.BLEND);
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(scissorX, height - (scissorY + scissorHeight), scissorWidth, scissorHeight);
    gl.useProgram(this.composite.program);
    gl.bindVertexArray(this.compositeVao);
    this.bindTexture(0, this.composite.uniforms.u_texture ?? null, targetA.texture);
    gl.uniform2f(this.composite.uniforms.u_resolution ?? null, width, height);
    gl.uniform4f(
      this.composite.uniforms.u_aabb ?? null,
      bounds.x,
      bounds.y,
      bounds.width,
      bounds.height,
    );
    gl.uniform2f(this.composite.uniforms.u_uvScale ?? null, uvScaleX, uvScaleY);
    gl.uniform2f(this.composite.uniforms.u_uvMax ?? null, uvMaxX, uvMaxY);
    gl.uniform4f(
      this.composite.uniforms.u_block ?? null,
      input.centerX,
      input.centerY,
      input.halfWidth,
      input.halfHeight,
    );
    gl.uniform4f(
      this.composite.uniforms.u_block2 ?? null,
      input.rotation,
      input.feather,
      Math.min(input.radius, Math.min(input.halfWidth, input.halfHeight)),
      input.opacity,
    );
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.disable(gl.SCISSOR_TEST);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const target of this.targets) deleteTarget(gl, target);
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.captureVao);
    gl.deleteVertexArray(this.blurVao);
    gl.deleteVertexArray(this.compositeVao);
    gl.deleteProgram(this.capture.program);
    gl.deleteProgram(this.blur.program);
    gl.deleteProgram(this.composite.program);
  }
}
