import {
  type BlurBounds,
  type BlurContext,
  type BlurSample,
  MAX_BLUR_BLOCKS,
  writeBlurBounds,
  writeBlurSample,
} from '@/engine/effects/blur';
import type { Project } from '@/state/schema';
import { BlurPass, type BlurPassInput } from './blurPass';
import { CaptionPass } from './captionPass';
import { hexToRgb } from './color';
import {
  CursorPass,
  type CursorPoint,
  createCursorPassInput,
  cursorSpriteMetrics,
  writeCursorPoint,
} from './cursorPass';
import {
  bindTarget,
  type CanvasLike,
  createContext,
  createGpuProgram,
  createQuadBuffer,
  createQuadVao,
  createTarget,
  deleteTarget,
  type GpuProgram,
  type RenderTarget,
} from './gl';
import { KeystrokePass } from './keystrokePass';
import { findSceneLayer, SceneBuilder, type UvRect, writeCoverUV } from './layout';
import { writeMotionBlurSample } from './math';
import { MatteTextureCache, type MatteTextureEntry } from './matteTexture';
import {
  BACKGROUND_FRAGMENT,
  DOWNSAMPLE_FRAGMENT,
  FILL_FRAGMENT,
  FRAMEBUFFER_VERTEX,
  FULLSCREEN_VERTEX,
  LAYER_FRAGMENT,
  LAYER_VERTEX,
  POST_FRAGMENT,
  UPSAMPLE_FRAGMENT,
} from './shaders';
import { TextureCache } from './texture';
import type {
  BuildSceneOptions,
  FrameSource,
  MatteSource,
  RenderCursor,
  RenderOptions,
  Scene,
  Viewport,
} from './types';

const BACKGROUND_UNIFORMS = [
  'u_kind',
  'u_from',
  'u_to',
  'u_angle',
  'u_time',
  'u_preset',
  'u_radial',
  'u_texture',
  'u_uvRect',
] as const;

const LAYER_UNIFORMS = [
  'u_rect',
  'u_resolution',
  'u_rotation',
  'u_expand',
  'u_texture',
  'u_size',
  'u_radius',
  'u_opacity',
  'u_shadowAlpha',
  'u_shadowBlur',
  'u_shadowOffset',
  'u_uvRect',
  'u_frame',
  'u_framePad',
  'u_frameColor',
  'u_maskKind',
  'u_maskNextKind',
  'u_maskMorph',
  'u_maskRadius',
  'u_maskFeather',
  'u_borderWidth',
  'u_borderColor',
  'u_matte',
  'u_matteEnabled',
  'u_matteSoftness',
] as const;

const POST_UNIFORMS = [
  'u_texture',
  'u_velocity',
  'u_resolution',
  'u_spotlight',
  'u_spotlightMeta',
] as const;
const FILL_UNIFORMS = ['u_color'] as const;
const BLUR_UNIFORMS = ['u_texture', 'u_texel'] as const;

const BLUR_LEVELS = 3;
const IDENTITY_VIEWPORT: Viewport = { offsetX: 0, offsetY: 0, scale: 1 };

/** Dual-Kawase levels for a 0..100 background blur; 0 means no blur pass. */
export function blurLevelsFor(blur: number): number {
  if (!(blur > 0.5)) return 0;
  const strength = Math.min(Math.max(blur, 0), 100) / 100;
  return Math.min(BLUR_LEVELS, Math.max(1, Math.round(strength * BLUR_LEVELS)));
}

/** Legacy shape used by the procedural demo scene; real frames use SceneLayer. */
export interface LayerFrame {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
  radius?: number;
}

interface Programs {
  background: GpuProgram;
  layer: GpuProgram;
  post: GpuProgram;
  fill: GpuProgram;
  downsample: GpuProgram;
  upsample: GpuProgram;
}

interface Vaos {
  background: WebGLVertexArrayObject;
  layer: WebGLVertexArrayObject;
  post: WebGLVertexArrayObject;
  fill: WebGLVertexArrayObject;
  downsample: WebGLVertexArrayObject;
  upsample: WebGLVertexArrayObject;
}

/**
 * Deterministic WebGL2 scene renderer shared by the live preview and the
 * offline exporter. The public entry point is `render(project, t, frameSource)`;
 * the same project time always produces the same pixels. `HTMLCanvasElement`
 * and `OffscreenCanvas` are both supported.
 */
export class Compositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly canvas: CanvasLike;
  private readonly programs: Programs;
  private readonly vaos: Vaos;
  private readonly quadBuffer: WebGLBuffer;
  private readonly textures: TextureCache;
  private readonly matteTextures: MatteTextureCache;
  private readonly sceneBuilder = new SceneBuilder();
  private readonly buildOptions: BuildSceneOptions = {};
  private readonly colorCache = new Map<string, [number, number, number]>();
  private readonly cropScratch = { x: 0, y: 0, width: 1, height: 1 };
  private readonly uvScratch: UvRect = { x: 0, y: 0, width: 1, height: 1 };
  private readonly blurScratch = { u: 0, v: 0, strength: 0 };
  private readonly blurSample: BlurSample = {
    active: false,
    opacity: 0,
    centerX: 0,
    centerY: 0,
    halfWidth: 0,
    halfHeight: 0,
    rotation: 0,
    radius: 0,
    feather: 0,
    strength: 0,
  };
  private readonly blurBounds: BlurBounds = { x: 0, y: 0, width: 0, height: 0 };
  private readonly blurClip: BlurBounds = { x: 0, y: 0, width: 0, height: 0 };
  private blurInput: BlurPassInput | null = null;
  private readonly blurContext: BlurContext = {
    width: 1,
    height: 1,
    cursor: null,
    zoomFocus: { x: 0.5, y: 0.5 },
  };
  private blurPass: BlurPass | null = null;
  private captionPass: CaptionPass | null = null;
  private keystrokePass: KeystrokePass | null = null;
  private cursorPass: CursorPass | null = null;
  private readonly cursorInput = createCursorPassInput();
  private readonly cursorHotspot: CursorPoint = { x: 0, y: 0 };
  private readonly cursorClick: CursorPoint = { x: 0, y: 0 };
  private sceneTarget: RenderTarget | null = null;
  private blurTargets: RenderTarget[] = [];
  private width = 1;
  private height = 1;
  private dpr = 1;
  private disposed = false;

  constructor(canvas: CanvasLike) {
    this.canvas = canvas;
    this.gl = createContext(canvas, {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
    });

    const gl = this.gl;
    this.programs = {
      background: createGpuProgram(gl, FULLSCREEN_VERTEX, BACKGROUND_FRAGMENT, BACKGROUND_UNIFORMS),
      layer: createGpuProgram(gl, LAYER_VERTEX, LAYER_FRAGMENT, LAYER_UNIFORMS),
      post: createGpuProgram(gl, FRAMEBUFFER_VERTEX, POST_FRAGMENT, POST_UNIFORMS),
      fill: createGpuProgram(gl, FULLSCREEN_VERTEX, FILL_FRAGMENT, FILL_UNIFORMS),
      downsample: createGpuProgram(gl, FRAMEBUFFER_VERTEX, DOWNSAMPLE_FRAGMENT, BLUR_UNIFORMS),
      upsample: createGpuProgram(gl, FRAMEBUFFER_VERTEX, UPSAMPLE_FRAGMENT, BLUR_UNIFORMS),
    };

    this.quadBuffer = createQuadBuffer(gl);
    this.vaos = {
      background: createQuadVao(gl, this.quadBuffer, this.programs.background.program),
      layer: createQuadVao(gl, this.quadBuffer, this.programs.layer.program),
      post: createQuadVao(gl, this.quadBuffer, this.programs.post.program),
      fill: createQuadVao(gl, this.quadBuffer, this.programs.fill.program),
      downsample: createQuadVao(gl, this.quadBuffer, this.programs.downsample.program),
      upsample: createQuadVao(gl, this.quadBuffer, this.programs.upsample.program),
    };
    this.textures = new TextureCache(gl);
    this.matteTextures = new MatteTextureCache(gl);

    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.SCISSOR_TEST);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.clearColor(0, 0, 0, 1);
  }

  /** Resize the backing store. The preview passes CSS pixels plus a capped DPR. */
  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    if (this.disposed) return;
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    const changed = width !== this.width || height !== this.height || !this.sceneTarget;
    this.dpr = dpr > 0 ? dpr : 1;
    if (!changed) return;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.disposeTargets();
    this.createTargets();
    this.gl.viewport(0, 0, width, height);
  }

  private createTargets(): void {
    const gl = this.gl;
    this.sceneTarget = createTarget(gl, this.width, this.height);
    this.blurTargets = [];
    let width = Math.max(1, Math.floor(this.width / 2));
    let height = Math.max(1, Math.floor(this.height / 2));
    for (let level = 0; level < BLUR_LEVELS; level += 1) {
      this.blurTargets.push(createTarget(gl, width, height));
      width = Math.max(1, Math.floor(width / 2));
      height = Math.max(1, Math.floor(height / 2));
    }
  }

  private disposeTargets(): void {
    const gl = this.gl;
    if (this.sceneTarget) deleteTarget(gl, this.sceneTarget);
    this.sceneTarget = null;
    for (const target of this.blurTargets) deleteTarget(gl, target);
    this.blurTargets = [];
  }

  private ensureTargets(): void {
    if (!this.sceneTarget) {
      this.createTargets();
      this.gl.viewport(0, 0, this.width, this.height);
    }
  }

  private color(hex: string): [number, number, number] {
    const cached = this.colorCache.get(hex);
    if (cached) return cached;
    const value = hexToRgb(hex);
    this.colorCache.set(hex, value);
    return value;
  }

  private uploadFrames(scene: Scene, frameSource: FrameSource): void {
    for (let index = 0; index < scene.layerCount; index += 1) {
      const layer = scene.layers[index];
      if (!layer) continue;
      this.textures.ensure(layer.assetId, frameSource, layer.sourceTime);
    }
    const background = scene.background;
    if (background.assetId) {
      this.textures.ensure(background.assetId, frameSource, background.sourceTime);
    }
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

  private drawBackgroundPass(
    scene: Scene,
    kind: number,
    uvRect: UvRect | null,
    texture: WebGLTexture | null,
  ): void {
    const gl = this.gl;
    const program = this.programs.background;
    gl.disable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vaos.background);
    const from = this.color(scene.background.from);
    const to = this.color(scene.background.to);
    gl.uniform1i(program.uniforms.u_kind ?? null, kind);
    gl.uniform3f(program.uniforms.u_from ?? null, from[0], from[1], from[2]);
    gl.uniform3f(program.uniforms.u_to ?? null, to[0], to[1], to[2]);
    gl.uniform1f(program.uniforms.u_angle ?? null, scene.background.angle);
    gl.uniform1f(program.uniforms.u_time ?? null, scene.time);
    gl.uniform1i(program.uniforms.u_preset ?? null, scene.background.preset);
    gl.uniform1i(program.uniforms.u_radial ?? null, scene.background.radial ? 1 : 0);
    if (uvRect && texture) {
      this.bindTexture(0, program.uniforms.u_texture ?? null, texture);
      gl.uniform4f(
        program.uniforms.u_uvRect ?? null,
        uvRect.x,
        uvRect.y,
        uvRect.width,
        uvRect.height,
      );
    } else {
      // Never leave a render-target texture bound while it is the draw target.
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
      gl.uniform1i(program.uniforms.u_texture ?? null, 0);
      gl.uniform4f(program.uniforms.u_uvRect ?? null, 0, 0, 1, 1);
    }
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
  }

  private presentTexture(texture: WebGLTexture): void {
    const gl = this.gl;
    const program = this.programs.post;
    gl.disable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vaos.post);
    this.bindTexture(0, program.uniforms.u_texture ?? null, texture);
    gl.uniform2f(program.uniforms.u_velocity ?? null, 0, 0);
    gl.uniform2f(program.uniforms.u_resolution ?? null, this.width, this.height);
    // This pass only presents the blurred background; spotlight/motion blur are
    // applied once, when the composed scene is presented.
    gl.uniform3f(program.uniforms.u_spotlight ?? null, 0, 0, 0);
    gl.uniform3f(program.uniforms.u_spotlightMeta ?? null, 0, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
  }

  private runBlur(levels: number): void {
    const gl = this.gl;
    const down = this.programs.downsample;
    const up = this.programs.upsample;
    const count = Math.min(levels, this.blurTargets.length);
    gl.disable(gl.BLEND);

    for (let level = 1; level < count; level += 1) {
      const source = this.blurTargets[level - 1];
      const target = this.blurTargets[level];
      if (!source || !target) continue;
      bindTarget(gl, target, this.width, this.height);
      gl.useProgram(down.program);
      gl.bindVertexArray(this.vaos.downsample);
      this.bindTexture(0, down.uniforms.u_texture ?? null, source.texture);
      gl.uniform2f(down.uniforms.u_texel ?? null, 1 / source.width, 1 / source.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    for (let level = count - 1; level > 0; level -= 1) {
      const source = this.blurTargets[level];
      const target = this.blurTargets[level - 1];
      if (!source || !target) continue;
      bindTarget(gl, target, this.width, this.height);
      gl.useProgram(up.program);
      gl.bindVertexArray(this.vaos.upsample);
      this.bindTexture(0, up.uniforms.u_texture ?? null, source.texture);
      gl.uniform2f(up.uniforms.u_texel ?? null, 1 / source.width, 1 / source.height);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    gl.enable(gl.BLEND);
  }

  private drawBackground(scene: Scene): void {
    const gl = this.gl;
    const background = scene.background;
    const media = background.type === 'image' || background.type === 'video';
    const entry = media && background.assetId ? this.textures.get(background.assetId) : undefined;

    if (entry) {
      const uvRect = writeCoverUV(
        this.uvScratch,
        entry.width,
        entry.height,
        this.width,
        this.height,
      );
      if (background.blur > 0.5 && this.blurTargets.length > 0) {
        const target = this.blurTargets[0];
        if (target) {
          bindTarget(gl, target, this.width, this.height);
          gl.clear(gl.COLOR_BUFFER_BIT);
          this.drawBackgroundPass(scene, 2, uvRect, entry.texture);
          this.runBlur(blurLevelsFor(background.blur));
          if (this.sceneTarget) bindTarget(gl, this.sceneTarget, this.width, this.height);
          this.presentTexture(target.texture);
          return;
        }
      }
      this.drawBackgroundPass(scene, 2, uvRect, entry.texture);
      return;
    }

    const kind = background.type === 'color' ? 0 : 1;
    this.drawBackgroundPass(scene, kind, null, null);
  }

  private drawLayers(scene: Scene, viewport: Viewport, matteSource?: MatteSource): void {
    const gl = this.gl;
    const program = this.programs.layer;
    if (scene.layerCount === 0) return;

    gl.enable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vaos.layer);
    gl.uniform2f(program.uniforms.u_resolution ?? null, this.width, this.height);
    // Sampler unit 1 is reserved for the optional webcam alpha mask.
    gl.uniform1i(program.uniforms.u_matte ?? null, 1);

    const scale = viewport.scale * this.dpr;
    const offsetX = viewport.offsetX * this.dpr;
    const offsetY = viewport.offsetY * this.dpr;

    for (let index = 0; index < scene.layerCount; index += 1) {
      const layer = scene.layers[index];
      if (!layer) continue;
      const entry = this.textures.get(layer.assetId);
      if (!entry) continue;

      const width = layer.width * scale;
      const height = layer.height * scale;
      if (width < 0.5 || height < 0.5) continue;

      const x = offsetX + layer.x * scale;
      const y = offsetY + layer.y * scale;
      const radius = layer.radius * scale;
      const shadowBlur = layer.shadowBlur * scale;
      const shadowOffsetY = layer.shadowOffsetY * scale;
      const shadowPad =
        layer.shadowOpacity > 0 ? Math.abs(shadowBlur) * 2 + Math.abs(shadowOffsetY) + 2 : 0;
      const framePad = layer.frame > 0 ? layer.framePad * scale : 0;
      const expand = Math.max(shadowPad, framePad) + 1;
      const maskRadius = layer.maskRadius * scale;
      const maskFeather = Math.max(0.75, layer.maskFeather * scale);
      const borderWidth = layer.borderWidth * scale;
      const frameColor = this.color(layer.frameColor);
      const borderColor = this.color(layer.borderColor);

      this.cropScratch.x = layer.cropX;
      this.cropScratch.y = layer.cropY;
      this.cropScratch.width = layer.cropWidth;
      this.cropScratch.height = layer.cropHeight;
      const uvRect = writeCoverUV(
        this.uvScratch,
        entry.width,
        entry.height,
        layer.width,
        layer.height,
        this.cropScratch,
      );

      gl.uniform4f(program.uniforms.u_rect ?? null, x, y, width, height);
      gl.uniform1f(program.uniforms.u_rotation ?? null, layer.rotation);
      gl.uniform1f(program.uniforms.u_expand ?? null, expand);
      gl.uniform2f(program.uniforms.u_size ?? null, width, height);
      gl.uniform1f(program.uniforms.u_radius ?? null, radius);
      gl.uniform1f(program.uniforms.u_opacity ?? null, layer.opacity);
      gl.uniform1f(program.uniforms.u_shadowAlpha ?? null, layer.shadowOpacity);
      gl.uniform1f(program.uniforms.u_shadowBlur ?? null, Math.max(0.001, shadowBlur));
      gl.uniform2f(program.uniforms.u_shadowOffset ?? null, 0, shadowOffsetY);
      gl.uniform4f(
        program.uniforms.u_uvRect ?? null,
        uvRect.x,
        uvRect.y,
        uvRect.width,
        uvRect.height,
      );
      gl.uniform1i(program.uniforms.u_frame ?? null, layer.frame);
      gl.uniform1f(program.uniforms.u_framePad ?? null, framePad);
      gl.uniform3f(
        program.uniforms.u_frameColor ?? null,
        frameColor[0],
        frameColor[1],
        frameColor[2],
      );
      gl.uniform1i(program.uniforms.u_maskKind ?? null, layer.maskKind);
      gl.uniform1i(program.uniforms.u_maskNextKind ?? null, layer.maskNextKind);
      gl.uniform1f(program.uniforms.u_maskMorph ?? null, layer.maskMorph);
      gl.uniform1f(program.uniforms.u_maskRadius ?? null, maskRadius);
      gl.uniform1f(program.uniforms.u_maskFeather ?? null, maskFeather);
      gl.uniform1f(program.uniforms.u_borderWidth ?? null, borderWidth);
      gl.uniform3f(
        program.uniforms.u_borderColor ?? null,
        borderColor[0],
        borderColor[1],
        borderColor[2],
      );

      let matteEntry: MatteTextureEntry | null = null;
      if (layer.matte && matteSource) {
        const frame = matteSource(layer.id, layer.sourceTime);
        if (frame) matteEntry = this.matteTextures.ensure(layer.id, frame);
      }
      gl.uniform1f(program.uniforms.u_matteEnabled ?? null, matteEntry ? 1 : 0);
      gl.uniform1f(program.uniforms.u_matteSoftness ?? null, layer.matteSoftness);
      if (matteEntry) this.bindTexture(1, program.uniforms.u_matte ?? null, matteEntry.texture);

      this.bindTexture(0, program.uniforms.u_texture ?? null, entry.texture);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  private drawBlackout(value: number): void {
    const gl = this.gl;
    const program = this.programs.fill;
    gl.enable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vaos.fill);
    gl.uniform4f(program.uniforms.u_color ?? null, 0, 0, 0, value);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  /**
   * Composite timeline blur / redaction blocks over the presented frame. Each
   * block captures only its AABB at a strength-derived resolution, runs a
   * separable two-pass Gaussian, then blends back through the rounded mask.
   */
  private drawBlurBlocks(
    scene: Scene,
    project: Project,
    time: number,
    viewport: Viewport,
    cursor: RenderOptions['cursor'],
  ): void {
    const blocks = Array.isArray(project.blurs) ? project.blurs : null;
    if (!blocks || blocks.length === 0 || !this.sceneTarget) return;

    const scale = viewport.scale * this.dpr;
    const offsetX = viewport.offsetX * this.dpr;
    const offsetY = viewport.offsetY * this.dpr;
    const canvasWidth = Math.max(1, project.canvas.width);
    const canvasHeight = Math.max(1, project.canvas.height);
    const context = this.blurContext;
    context.width = canvasWidth;
    context.height = canvasHeight;
    context.cursor = cursor ?? null;
    const zoomFocus = context.zoomFocus;
    if (zoomFocus) {
      zoomFocus.x = scene.camera.centerX / canvasWidth;
      zoomFocus.y = scene.camera.centerY / canvasHeight;
    }

    let drawn = 0;
    for (const block of blocks) {
      if (drawn >= MAX_BLUR_BLOCKS) break;
      if (!block) continue;
      const sample = writeBlurSample(this.blurSample, block, time, context);
      if (!sample.active || sample.opacity <= 0.001) continue;

      const centerX = offsetX + sample.centerX * scale;
      const centerY = offsetY + sample.centerY * scale;
      const halfWidth = sample.halfWidth * scale;
      const halfHeight = sample.halfHeight * scale;
      const feather = sample.feather * scale;
      const radius = sample.radius * scale;
      if (halfWidth < 1 || halfHeight < 1) continue;

      const bounds = writeBlurBounds(
        this.blurBounds,
        centerX,
        centerY,
        halfWidth,
        halfHeight,
        sample.rotation,
        feather + 2,
      );
      const clip = this.blurClip;
      clip.x = Math.max(0, bounds.x);
      clip.y = Math.max(0, bounds.y);
      clip.width = Math.min(this.width, bounds.x + bounds.width) - clip.x;
      clip.height = Math.min(this.height, bounds.y + bounds.height) - clip.y;
      if (clip.width < 2 || clip.height < 2) continue;

      if (!this.blurPass) this.blurPass = new BlurPass(this.gl);
      if (!this.blurInput) {
        this.blurInput = {
          source: this.sceneTarget.texture,
          bounds,
          clip,
          centerX: 0,
          centerY: 0,
          halfWidth: 0,
          halfHeight: 0,
          rotation: 0,
          feather: 0,
          radius: 0,
          strength: 0,
          opacity: 0,
          width: this.width,
          height: this.height,
        };
      }
      const input = this.blurInput;
      input.source = this.sceneTarget.texture;
      input.centerX = centerX;
      input.centerY = centerY;
      input.halfWidth = halfWidth;
      input.halfHeight = halfHeight;
      input.rotation = sample.rotation;
      input.feather = feather;
      input.radius = radius;
      input.strength = sample.strength;
      input.opacity = sample.opacity;
      input.width = this.width;
      input.height = this.height;
      this.blurPass.draw(input);
      drawn += 1;
    }
  }

  private present(scene: Scene, viewport: Viewport, project: Project): void {
    const gl = this.gl;
    if (!this.sceneTarget) return;
    const frameSeconds = 1 / Math.max(1, project.canvas.fps);
    const projectToPixels = viewport.scale * this.dpr;
    const blur = writeMotionBlurSample(
      this.blurScratch,
      scene.camera,
      frameSeconds,
      projectToPixels,
      projectToPixels,
      this.width,
      this.height,
      scene.motionBlur,
    );

    const program = this.programs.post;
    gl.disable(gl.BLEND);
    gl.useProgram(program.program);
    gl.bindVertexArray(this.vaos.post);
    this.bindTexture(0, program.uniforms.u_texture ?? null, this.sceneTarget.texture);
    gl.uniform2f(program.uniforms.u_velocity ?? null, blur.u, blur.v);
    gl.uniform2f(program.uniforms.u_resolution ?? null, this.width, this.height);

    const spotlight = scene.spotlight;
    const centerX = viewport.offsetX * this.dpr + spotlight.centerX * projectToPixels;
    const centerY = viewport.offsetY * this.dpr + spotlight.centerY * projectToPixels;
    const radius = spotlight.radius * projectToPixels;
    const feather = spotlight.feather * projectToPixels;
    const enabled = spotlight.enabled && spotlight.dim > 0.001 && radius > 0.5;
    gl.uniform3f(program.uniforms.u_spotlight ?? null, centerX, centerY, radius);
    gl.uniform3f(program.uniforms.u_spotlightMeta ?? null, feather, spotlight.dim, enabled ? 1 : 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.enable(gl.BLEND);
  }

  /**
   * Draw the synthetic cursor over the presented scene. It runs after post (so camera motion blur
   * and the spotlight cannot smear it) and before captions/redactions.
   */
  private drawCursor(scene: Scene, viewport: Viewport, cursor: RenderCursor | undefined): void {
    if (!cursor || cursor.visible === false) return;
    if (!scene.cursorEnabled && cursor.force !== true) return;
    const opacity = Math.min(Math.max(cursor.opacity ?? 1, 0), 1);
    if (opacity <= 0.001) return;

    if (!this.cursorPass) this.cursorPass = new CursorPass(this.gl);
    const layer = cursor.clipId ? findSceneLayer(scene, cursor.clipId) : null;
    const metrics = cursorSpriteMetrics(
      cursor.style ?? layer?.cursorStyle ?? 'precise',
      cursor.shape ?? 'arrow',
      cursor.size ?? (layer ? layer.cursorSize * 3.6 : 3.6),
      this.width,
      this.height,
    );
    const hotspot = writeCursorPoint(
      this.cursorHotspot,
      scene,
      viewport,
      this.dpr,
      cursor.x,
      cursor.y,
      cursor.clipId,
    );

    const shortSide = Math.min(this.width, this.height);
    const blurStrength = cursor.blurActive ? Math.min(Math.max(cursor.blurStrength ?? 0, 0), 1) : 0;
    const blurPixels = Math.min(
      Math.max((cursor.blurLength ?? 0) * shortSide * blurStrength, 0),
      shortSide * 0.03,
    );
    const angle = Number.isFinite(cursor.blurAngle ?? 0) ? (cursor.blurAngle ?? 0) : 0;

    const input = this.cursorInput;
    input.width = this.width;
    input.height = this.height;
    input.centerX = hotspot.x;
    input.centerY = hotspot.y;
    input.size = metrics.size;
    input.hotspotX = metrics.hotspotX;
    input.hotspotY = metrics.hotspotY;
    input.opacity = opacity;
    input.style = metrics.style;
    input.shape = metrics.shape;
    input.blurX = Math.cos(angle) * blurPixels;
    input.blurY = Math.sin(angle) * blurPixels;
    input.rippleActive =
      cursor.rippleActive === true &&
      (cursor.rippleOpacity ?? 0) > 0.001 &&
      (cursor.rippleProgress ?? 0) < 1;
    input.rippleOpacity = cursor.rippleOpacity ?? 0;
    input.rippleProgress = cursor.rippleProgress ?? 0;
    if (input.rippleActive) {
      const click = writeCursorPoint(
        this.cursorClick,
        scene,
        viewport,
        this.dpr,
        cursor.rippleX ?? cursor.x,
        cursor.rippleY ?? cursor.y,
        cursor.clipId,
      );
      input.rippleX = click.x;
      input.rippleY = click.y;
    } else {
      input.rippleX = hotspot.x;
      input.rippleY = hotspot.y;
    }

    this.cursorPass.draw(input);
  }

  private drawCaptions(
    project: Project,
    time: number,
    viewport: Viewport,
    scene: Scene,
    options: RenderOptions | undefined,
  ): void {
    if (options?.captions === false) return;
    if (!Array.isArray(project.captions) || project.captions.length === 0) return;
    if (!this.captionPass) this.captionPass = new CaptionPass(this.gl);

    const scale = viewport.scale * this.dpr;
    this.captionPass.draw({
      project,
      time,
      captionScale: options?.captionScale,
      theme: options?.captionTheme,
      x: viewport.offsetX * this.dpr,
      y: viewport.offsetY * this.dpr,
      width: project.canvas.width * scale,
      height: project.canvas.height * scale,
      targetWidth: this.width,
      targetHeight: this.height,
      blackout: scene.blackout,
    });
  }

  private drawKeystrokes(
    project: Project,
    time: number,
    viewport: Viewport,
    scene: Scene,
    options: RenderOptions | undefined,
  ): void {
    if (options?.keystrokes === false) return;
    const blocks = project.keystrokes;
    if (!Array.isArray(blocks) || blocks.length === 0) return;
    if (project.keystrokeStyle?.enabled === false) return;
    if (!this.keystrokePass) this.keystrokePass = new KeystrokePass(this.gl);

    const scale = viewport.scale * this.dpr;
    this.keystrokePass.draw({
      project,
      time,
      scale: options?.keystrokeScale,
      x: viewport.offsetX * this.dpr,
      y: viewport.offsetY * this.dpr,
      width: project.canvas.width * scale,
      height: project.canvas.height * scale,
      targetWidth: this.width,
      targetHeight: this.height,
      blackout: scene.blackout,
    });
  }

  /**
   * Draw one deterministic frame. `options.viewport` maps project pixels to CSS
   * pixels (the preview letterbox); export omits it so the frame renders 1:1.
   */ render(
    project: Project,
    time: number,
    frameSource: FrameSource,
    options?: RenderOptions,
  ): void {
    if (this.disposed) return;
    this.ensureTargets();
    const viewport = options?.viewport ?? IDENTITY_VIEWPORT;

    this.buildOptions.camera = options?.camera;
    this.buildOptions.useKeyframeCamera = options?.useKeyframeCamera;
    const scene = this.sceneBuilder.build(project, time, this.buildOptions);
    this.uploadFrames(scene, frameSource);

    const gl = this.gl;
    if (!this.sceneTarget) return;
    bindTarget(gl, this.sceneTarget, this.width, this.height);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawBackground(scene);
    bindTarget(gl, this.sceneTarget, this.width, this.height);
    this.drawLayers(scene, viewport, options?.matteSource);
    if (scene.blackout > 0.001) this.drawBlackout(scene.blackout);

    bindTarget(gl, null, this.width, this.height);
    this.present(scene, viewport, project);
    // The cursor sits above the composited scene but below captions and redactions.
    this.drawCursor(scene, viewport, options?.cursor);
    // Captions are a post pass so camera motion blur and the spotlight never
    // smear them. Redaction blocks still composite on top.
    this.drawCaptions(project, time, viewport, scene, options);
    this.drawKeystrokes(project, time, viewport, scene, options);
    this.drawBlurBlocks(scene, project, time, viewport, options?.cursor);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    this.textures.dispose();
    this.matteTextures.dispose();
    this.disposeTargets();
    this.blurPass?.dispose();
    this.blurPass = null;
    this.captionPass?.dispose();
    this.captionPass = null;
    this.keystrokePass?.dispose();
    this.keystrokePass = null;
    this.cursorPass?.dispose();
    this.cursorPass = null;
    gl.deleteBuffer(this.quadBuffer);
    for (const vao of Object.values(this.vaos)) gl.deleteVertexArray(vao);
    for (const program of Object.values(this.programs)) gl.deleteProgram(program.program);
    this.colorCache.clear();
  }
}
