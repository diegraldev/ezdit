import {
  activeKeystrokes,
  DEFAULT_KEYSTROKE_THEME,
  keystrokeFont,
  keystrokesOpacityAt,
  layoutKeystrokeChips,
  resolveKeystrokeStyle,
} from '@/engine/keystrokes';
import type { KeystrokeChip, Project } from '@/state/schema';
import { createGpuProgram, createQuadBuffer, createQuadVao, type GpuProgram, required } from './gl';
import { CAPTION_FRAGMENT, CAPTION_VERTEX } from './shaders';

const UNIFORMS = ['u_rect', 'u_resolution', 'u_texture', 'u_opacity'] as const;
/** Chips rasterise at project resolution, capped like a 1080p master. */
const MAX_TEXTURE_WIDTH = 1920;

type TextContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface TextCanvas {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  context: TextContext2D;
}

export interface KeystrokeDrawInput {
  project: Project;
  time: number;
  /** Multiplies the authored chip size. */
  scale?: number;
  /** Project rect in device pixels (already mapped through the viewport). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Output size in device pixels. */
  targetWidth: number;
  targetHeight: number;
  /** Full-frame black fade, so chips fade with the scene. */
  blackout: number;
}

function createTextCanvas(width: number, height: number): TextCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to create the keystroke canvas');
    return { canvas, context };
  }
  if (typeof document === 'undefined') {
    throw new Error('Keystroke overlays need an OffscreenCanvas or a DOM canvas');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to create the keystroke canvas');
  return { canvas, context };
}

function roundedRectPath(
  context: TextContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
  context.beginPath();
  context.moveTo(x + r, y);
  context.lineTo(x + width - r, y);
  context.arcTo(x + width, y, x + width, y + r, r);
  context.lineTo(x + width, y + height - r);
  context.arcTo(x + width, y + height, x + width - r, y + height, r);
  context.lineTo(x + r, y + height);
  context.arcTo(x, y + height, x, y + height - r, r);
  context.lineTo(x, y + r);
  context.arcTo(x, y, x + r, y, r);
  context.closePath();
}

/**
 * Optional burned-in keystroke chips. Like the caption pass, text is rasterised
 * into one Canvas2D texture only when the active chip set, its style or the
 * canvas size changes; fades and scrubbing only move one opacity uniform.
 */
export class KeystrokePass {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: GpuProgram;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private texture: WebGLTexture | null = null;
  private surface: TextCanvas | null = null;
  private width = 0;
  private height = 0;
  private disposed = false;

  private readonly active: KeystrokeChip[] = [];
  private readonly cached: KeystrokeChip[] = [];
  private cachedPosition = '';
  private cachedSize = Number.NaN;
  private cachedOpacity = Number.NaN;
  private cachedScale = Number.NaN;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.program = createGpuProgram(gl, CAPTION_VERTEX, CAPTION_FRAGMENT, UNIFORMS);
    this.buffer = createQuadBuffer(gl);
    this.vao = createQuadVao(gl, this.buffer, this.program.program);

    const texture = required(gl.createTexture(), 'Unable to create the keystroke texture');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texture = texture;
  }

  private ensureSurface(width: number, height: number): TextCanvas {
    if (this.surface && this.width === width && this.height === height) return this.surface;
    const surface = this.surface ?? createTextCanvas(width, height);
    surface.canvas.width = width;
    surface.canvas.height = height;
    this.surface = surface;
    this.width = width;
    this.height = height;
    return surface;
  }

  private changed(
    styleSize: number,
    styleOpacity: number,
    position: string,
    scale: number,
  ): boolean {
    if (this.cachedSize !== styleSize || this.cachedOpacity !== styleOpacity) return true;
    if (this.cachedPosition !== position) return true;
    if (this.cachedScale !== scale) return true;
    if (this.active.length !== this.cached.length) return true;
    for (let index = 0; index < this.active.length; index += 1) {
      if (this.active[index] !== this.cached[index]) return true;
    }
    return false;
  }

  private rasterise(
    context: TextContext2D,
    style: ReturnType<typeof resolveKeystrokeStyle>,
    scale: number,
    width: number,
    height: number,
    active: KeystrokeChip[],
  ): void {
    context.clearRect(0, 0, width, height);
    context.font = keystrokeFont({
      position: style.position,
      size: Math.max(6, style.size * scale),
      opacity: 1,
    });
    const chips = layoutKeystrokeChips(active, style, {
      canvasWidth: width,
      canvasHeight: height,
      scale,
      measureText: (text) => context.measureText(text).width,
    });
    const theme = DEFAULT_KEYSTROKE_THEME;
    for (const chip of chips) {
      context.font = keystrokeFont({
        position: style.position,
        size: chip.fontSize,
        opacity: 1,
      });
      roundedRectPath(context, chip.x, chip.y, chip.width, chip.height, chip.radius);
      context.fillStyle = theme.plate;
      context.fill();
      context.strokeStyle = theme.plateStroke;
      context.lineWidth = Math.max(1, chip.fontSize * 0.035);
      context.stroke();
      context.fillStyle = theme.text;
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      context.fillText(
        chip.text,
        chip.x + chip.paddingX,
        chip.y + chip.height / 2 + chip.fontSize * 0.02,
      );
    }

    if (!this.texture) return;
    const canvas = this.surface?.canvas;
    if (!canvas) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
  }

  /** @returns opacity in `0..1`, or 0 when nothing is visible. */
  private prepare(
    project: Project,
    time: number,
    scale: number,
    style: ReturnType<typeof resolveKeystrokeStyle>,
  ): number {
    const active = this.active;
    active.length = 0;
    const blocks = Array.isArray(project.keystrokes) ? project.keystrokes : [];
    if (project.keystrokeStyle?.enabled !== false && blocks.length > 0) {
      for (const block of activeKeystrokes(blocks, time)) active.push(block);
    }
    if (active.length === 0) return 0;

    const projectWidth = Math.max(1, project.canvas.width);
    const projectHeight = Math.max(1, project.canvas.height);
    const width = Math.max(1, Math.min(MAX_TEXTURE_WIDTH, Math.round(projectWidth)));
    const height = Math.max(1, Math.round((width * projectHeight) / projectWidth));

    const surface = this.ensureSurface(width, height);
    if (this.changed(style.size, style.opacity, style.position, scale)) {
      this.rasterise(surface.context, style, scale, width, height, active);
      this.cached.length = 0;
      for (const block of active) this.cached.push(block);
      this.cachedPosition = style.position;
      this.cachedSize = style.size;
      this.cachedOpacity = style.opacity;
      this.cachedScale = scale;
    }

    return keystrokesOpacityAt(active, time) * style.opacity;
  }

  draw(input: KeystrokeDrawInput): void {
    if (this.disposed || !this.texture) return;
    const style = resolveKeystrokeStyle(
      input.project.keystrokeStyle,
      Math.min(MAX_TEXTURE_WIDTH, input.project.canvas.width),
    );
    const opacity = this.prepare(input.project, input.time, input.scale ?? 1, style);
    if (opacity <= 0.002) return;
    const fade = opacity * Math.max(0, 1 - input.blackout);
    if (fade <= 0.002) return;

    const gl = this.gl;
    gl.enable(gl.BLEND);
    gl.useProgram(this.program.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.uniform1i(this.program.uniforms.u_texture ?? null, 0);
    gl.uniform4f(this.program.uniforms.u_rect ?? null, input.x, input.y, input.width, input.height);
    gl.uniform2f(this.program.uniforms.u_resolution ?? null, input.targetWidth, input.targetHeight);
    gl.uniform1f(this.program.uniforms.u_opacity ?? null, fade);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    if (this.texture) gl.deleteTexture(this.texture);
    this.texture = null;
    gl.deleteBuffer(this.buffer);
    gl.deleteVertexArray(this.vao);
    gl.deleteProgram(this.program.program);
    this.active.length = 0;
    this.cached.length = 0;
    this.surface = null;
  }
}
