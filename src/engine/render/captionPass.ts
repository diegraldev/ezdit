import {
  activeWordIndex,
  type CaptionBlock,
  type CaptionMeasure,
  type CaptionTheme,
  captionFont,
  captionsOpacityAt,
  DEFAULT_CAPTION_THEME,
  layoutCaptionBlocks,
  type ResolvedCaptionStyle,
} from '@/engine/captions';
import type { Project } from '@/state/schema';
import { createGpuProgram, createQuadBuffer, createQuadVao, type GpuProgram, required } from './gl';
import { CAPTION_FRAGMENT, CAPTION_VERTEX } from './shaders';

const CAPTION_UNIFORMS = ['u_rect', 'u_resolution', 'u_texture', 'u_opacity'] as const;
/** Caption text is rasterised at project resolution, capped like a 1080p master. */
const MAX_TEXTURE_WIDTH = 1920;

type CaptionContext2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface CaptionCanvas {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  context: CaptionContext2D;
}

export interface CaptionDrawInput {
  project: Project;
  time: number;
  captionScale?: number;
  /** Palette override; defaults to the Graphite & Bone theme. */
  theme?: CaptionTheme;
  /** Project rect in device pixels (already mapped through the viewport). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Output size in device pixels. */
  targetWidth: number;
  targetHeight: number;
  /** Full-frame black fade, so captions fade with the scene. */
  blackout: number;
}

function createCaptionCanvas(width: number, height: number): CaptionCanvas {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Unable to create the caption canvas');
    return { canvas, context };
  }
  if (typeof document === 'undefined') {
    throw new Error('Captions need an OffscreenCanvas or a DOM canvas');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Unable to create the caption canvas');
  return { canvas, context };
}

function roundedRectPath(
  context: CaptionContext2D,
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
 * Burned-in captions. Text is rasterised into one Canvas2D texture only when the
 * active caption set, its style or the highlighted word changes. Between those
 * changes the compositor reuses the texture and only updates one opacity
 * uniform, so scrubbing and 60 fps playback never re-rasterise or re-upload.
 */
export class CaptionPass {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: GpuProgram;
  private readonly buffer: WebGLBuffer;
  private readonly vao: WebGLVertexArrayObject;
  private texture: WebGLTexture | null = null;
  private surface: CaptionCanvas | null = null;
  private width = 0;
  private height = 0;
  private disposed = false;

  private readonly active: NonNullable<Project['captions']> = [];
  private readonly activeWords: number[] = [];
  private readonly cached: NonNullable<Project['captions']> = [];
  private readonly cachedWords: number[] = [];
  private readonly cachedTheme: CaptionTheme = { ...DEFAULT_CAPTION_THEME };
  private cachedScale = Number.NaN;

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl;
    this.program = createGpuProgram(gl, CAPTION_VERTEX, CAPTION_FRAGMENT, CAPTION_UNIFORMS);
    this.buffer = createQuadBuffer(gl);
    this.vao = createQuadVao(gl, this.buffer, this.program.program);

    const texture = required(gl.createTexture(), 'Unable to create the caption texture');
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.texture = texture;
  }

  private ensureSurface(width: number, height: number): CaptionCanvas {
    if (this.surface && this.width === width && this.height === height) return this.surface;
    const surface = this.surface ?? createCaptionCanvas(width, height);
    surface.canvas.width = width;
    surface.canvas.height = height;
    this.surface = surface;
    this.width = width;
    this.height = height;
    return surface;
  }

  private changed(
    active: NonNullable<Project['captions']>,
    words: number[],
    scale: number,
    theme: CaptionTheme,
    textureWidth: number,
    textureHeight: number,
  ): boolean {
    if (textureWidth !== this.width || textureHeight !== this.height) return true;
    if (scale !== this.cachedScale) return true;
    if (
      theme.text !== this.cachedTheme.text ||
      theme.activeWord !== this.cachedTheme.activeWord ||
      theme.plate !== this.cachedTheme.plate ||
      theme.plateStroke !== this.cachedTheme.plateStroke
    ) {
      return true;
    }
    if (active.length !== this.cached.length) return true;
    for (let index = 0; index < active.length; index += 1) {
      if (active[index] !== this.cached[index]) return true;
      if (words[index] !== this.cachedWords[index]) return true;
    }
    return false;
  }

  private measure(
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  ): CaptionMeasure {
    return (text: string, style: ResolvedCaptionStyle) => {
      context.font = captionFont(style);
      return context.measureText(text).width;
    };
  }

  private drawBlock(
    context: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    block: CaptionBlock,
    activeWord: number,
    theme: CaptionTheme,
  ): void {
    const { style } = block;
    context.save();
    roundedRectPath(context, block.x, block.y, block.width, block.height, block.radius);
    context.fillStyle = theme.plate;
    context.fill();
    context.strokeStyle = theme.plateStroke;
    context.lineWidth = 1;
    context.stroke();

    context.font = captionFont(style);
    context.textBaseline = 'middle';
    context.textAlign = 'left';
    context.shadowColor = 'rgba(0, 0, 0, 0.45)';
    context.shadowBlur = style.size * 0.18;
    context.shadowOffsetY = style.size * 0.04;

    for (let lineIndex = 0; lineIndex < block.lines.length; lineIndex += 1) {
      const line = block.lines[lineIndex];
      if (!line) continue;
      const lineX = block.x + (block.width - line.width) / 2;
      const lineY = block.y + block.paddingY + block.lineHeight * (lineIndex + 0.5);
      for (const token of line.tokens) {
        const highlighted = token.wordIndex >= 0 && token.wordIndex === activeWord;
        context.fillStyle = highlighted ? theme.activeWord : theme.text;
        context.fillText(token.text, lineX + token.x, lineY);
      }
    }
    context.restore();
  }

  private rasterise(
    scale: number,
    width: number,
    height: number,
    active: NonNullable<Project['captions']>,
    theme: CaptionTheme,
  ): void {
    const surface = this.ensureSurface(width, height);
    const context = surface.context;
    context.clearRect(0, 0, width, height);
    const measure = this.measure(context);
    const blocks = layoutCaptionBlocks(active, {
      canvasWidth: width,
      canvasHeight: height,
      scale,
      measureText: measure,
    });
    for (const block of blocks) {
      const index = active.indexOf(block.caption);
      const activeWord = index >= 0 ? (this.activeWords[index] ?? -1) : -1;
      this.drawBlock(context, block, activeWord, theme);
    }

    const gl = this.gl;
    if (!this.texture) return;
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, surface.canvas);
  }

  /** @returns opacity in `0..1`, or 0 when nothing is visible. */
  private prepare(
    project: Project,
    time: number,
    captionScale: number,
    theme: CaptionTheme,
  ): number {
    const active = this.active;
    const words = this.activeWords;
    active.length = 0;
    words.length = 0;

    const captions = Array.isArray(project.captions) ? project.captions : [];
    for (const caption of captions) {
      if (time < caption.start || time >= caption.end) continue;
      active.push(caption);
      words.push(activeWordIndex(caption, time));
    }
    if (active.length === 0) return 0;

    const projectWidth = Math.max(1, project.canvas.width);
    const projectHeight = Math.max(1, project.canvas.height);
    const width = Math.max(1, Math.min(MAX_TEXTURE_WIDTH, Math.round(projectWidth)));
    const height = Math.max(1, Math.round((width * projectHeight) / projectWidth));
    const scale = captionScale && captionScale > 0 ? captionScale : 1;

    if (this.changed(active, words, scale, theme, width, height)) {
      this.rasterise(scale, width, height, active, theme);
      this.cached.length = 0;
      this.cachedWords.length = 0;
      for (let index = 0; index < active.length; index += 1) {
        const caption = active[index];
        if (caption) this.cached.push(caption);
        this.cachedWords.push(words[index] ?? -1);
      }
      this.cachedTheme.text = theme.text;
      this.cachedTheme.activeWord = theme.activeWord;
      this.cachedTheme.plate = theme.plate;
      this.cachedTheme.plateStroke = theme.plateStroke;
      this.cachedScale = scale;
    }

    return captionsOpacityAt(active, time);
  }

  draw(input: CaptionDrawInput): void {
    if (this.disposed || !this.texture) return;
    const theme = input.theme ?? DEFAULT_CAPTION_THEME;
    const opacity = this.prepare(input.project, input.time, input.captionScale ?? 1, theme);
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
    this.cached.length = 0;
    this.active.length = 0;
    this.cachedWords.length = 0;
    this.activeWords.length = 0;
    this.surface = null;
  }
}
