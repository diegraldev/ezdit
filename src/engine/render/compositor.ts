import type { Viewport } from '@/editor/preview/viewport';
import { hexToRgb } from './color';
import { BACKGROUND_FRAGMENT, BACKGROUND_VERTEX, LAYER_FRAGMENT, LAYER_VERTEX } from './shaders';

export interface LayerFrame {
  id: string;
  /** Top-left in project pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
  radius?: number;
}

export interface Scene {
  background: { from: string; to: string; angle: number };
  viewport: Viewport;
  layers: LayerFrame[];
}

interface TextureEntry {
  texture: WebGLTexture;
  width: number;
  height: number;
}

function required<T>(value: T | null, message: string): T {
  if (value === null) throw new Error(message);
  return value;
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = required(gl.createShader(type), 'Unable to create shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) ?? 'unknown shader error';
    gl.deleteShader(shader);
    throw new Error(`Shader compile failed: ${log}`);
  }
  return shader;
}

function link(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = required(gl.createProgram(), 'Unable to create program');
  const vs = compile(gl, gl.VERTEX_SHADER, vertex);
  const fs = compile(gl, gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`Program link failed: ${log}`);
  }
  return program;
}

/**
 * Minimal WebGL2 compositor: one background pass plus one textured quad per
 * visible layer. No scene graph, no retained state, one draw call per layer.
 */
export class Compositor {
  private readonly gl: WebGL2RenderingContext;
  private readonly backgroundProgram: WebGLProgram;
  private readonly layerProgram: WebGLProgram;
  private readonly quadBuffer: WebGLBuffer;
  private readonly backgroundVao: WebGLVertexArrayObject;
  private readonly layerVao: WebGLVertexArrayObject;
  private readonly backgroundUniforms: {
    from: WebGLUniformLocation;
    to: WebGLUniformLocation;
    angle: WebGLUniformLocation;
    time: WebGLUniformLocation;
  };
  private readonly layerUniforms: {
    rect: WebGLUniformLocation;
    resolution: WebGLUniformLocation;
    rotation: WebGLUniformLocation;
    texture: WebGLUniformLocation;
    size: WebGLUniformLocation;
    radius: WebGLUniformLocation;
    opacity: WebGLUniformLocation;
  };
  private readonly textures = new Map<string, TextureEntry>();
  private width = 1;
  private height = 1;
  private dpr = 1;
  private disposed = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = required(
      canvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        depth: false,
        stencil: false,
        powerPreference: 'high-performance',
        premultipliedAlpha: true,
        preserveDrawingBuffer: false,
      }),
      'WebGL2 is required to render the preview',
    );
    this.gl = gl;

    this.backgroundProgram = link(gl, BACKGROUND_VERTEX, BACKGROUND_FRAGMENT);
    this.layerProgram = link(gl, LAYER_VERTEX, LAYER_FRAGMENT);

    this.quadBuffer = required(gl.createBuffer(), 'Unable to create quad buffer');
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);

    this.backgroundVao = this.createVao(this.backgroundProgram);
    this.layerVao = this.createVao(this.layerProgram);

    this.backgroundUniforms = {
      from: required(gl.getUniformLocation(this.backgroundProgram, 'u_from'), 'u_from'),
      to: required(gl.getUniformLocation(this.backgroundProgram, 'u_to'), 'u_to'),
      angle: required(gl.getUniformLocation(this.backgroundProgram, 'u_angle'), 'u_angle'),
      time: required(gl.getUniformLocation(this.backgroundProgram, 'u_time'), 'u_time'),
    };
    this.layerUniforms = {
      rect: required(gl.getUniformLocation(this.layerProgram, 'u_rect'), 'u_rect'),
      resolution: required(
        gl.getUniformLocation(this.layerProgram, 'u_resolution'),
        'u_resolution',
      ),
      rotation: required(gl.getUniformLocation(this.layerProgram, 'u_rotation'), 'u_rotation'),
      texture: required(gl.getUniformLocation(this.layerProgram, 'u_texture'), 'u_texture'),
      size: required(gl.getUniformLocation(this.layerProgram, 'u_size'), 'u_size'),
      radius: required(gl.getUniformLocation(this.layerProgram, 'u_radius'), 'u_radius'),
      opacity: required(gl.getUniformLocation(this.layerProgram, 'u_opacity'), 'u_opacity'),
    };

    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  }

  private createVao(program: WebGLProgram): WebGLVertexArrayObject {
    const gl = this.gl;
    const vao = required(gl.createVertexArray(), 'Unable to create vertex array');
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.quadBuffer);
    const location = gl.getAttribLocation(program, 'a_pos');
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
    return vao;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const width = Math.max(1, Math.round(cssWidth * dpr));
    const height = Math.max(1, Math.round(cssHeight * dpr));
    this.dpr = dpr;
    if (width === this.width && height === this.height) return;
    this.width = width;
    this.height = height;
    this.canvas.width = width;
    this.canvas.height = height;
    this.gl.viewport(0, 0, width, height);
  }

  upload(id: string, source: TexImageSource): void {
    const gl = this.gl;
    let entry = this.textures.get(id);
    if (!entry) {
      const texture = required(gl.createTexture(), 'Unable to create texture');
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      entry = { texture, width: 0, height: 0 };
      this.textures.set(id, entry);
    }
    gl.bindTexture(gl.TEXTURE_2D, entry.texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    const candidate = source as { width?: number; height?: number; displayWidth?: number };
    entry.width = candidate.displayWidth ?? candidate.width ?? entry.width;
    entry.height = candidate.height ?? entry.height;
  }

  private drawBackground(scene: Scene, time: number): void {
    const gl = this.gl;
    const [fromR, fromG, fromB] = hexToRgb(scene.background.from);
    const [toR, toG, toB] = hexToRgb(scene.background.to);
    gl.disable(gl.BLEND);
    gl.useProgram(this.backgroundProgram);
    gl.bindVertexArray(this.backgroundVao);
    gl.uniform3f(this.backgroundUniforms.from, fromR, fromG, fromB);
    gl.uniform3f(this.backgroundUniforms.to, toR, toG, toB);
    gl.uniform1f(this.backgroundUniforms.angle, (scene.background.angle * Math.PI) / 180);
    gl.uniform1f(this.backgroundUniforms.time, time);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }

  render(scene: Scene, time: number): void {
    if (this.disposed) return;
    const gl = this.gl;
    gl.clearColor(0.02, 0.027, 0.04, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    this.drawBackground(scene, time);

    gl.enable(gl.BLEND);
    gl.useProgram(this.layerProgram);
    gl.bindVertexArray(this.layerVao);
    gl.uniform2f(this.layerUniforms.resolution, this.width, this.height);

    for (const layer of scene.layers) {
      const entry = this.textures.get(layer.id);
      if (!entry) continue;
      const { offsetX, offsetY, scale } = scene.viewport;
      const scaleFactor = (layer.scale ?? 1) * scale * this.dpr;
      const x = (offsetX + layer.x * scale) * this.dpr;
      const y = (offsetY + layer.y * scale) * this.dpr;
      const width = layer.width * scaleFactor;
      const height = layer.height * scaleFactor;
      if (width < 1 || height < 1) continue;

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, entry.texture);
      gl.uniform1i(this.layerUniforms.texture, 0);
      gl.uniform4f(this.layerUniforms.rect, x, y, width, height);
      gl.uniform2f(this.layerUniforms.size, width, height);
      gl.uniform1f(this.layerUniforms.radius, (layer.radius ?? 0) * scaleFactor);
      gl.uniform1f(this.layerUniforms.opacity, layer.opacity ?? 1);
      gl.uniform1f(this.layerUniforms.rotation, layer.rotation ?? 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;
    for (const entry of this.textures.values()) gl.deleteTexture(entry.texture);
    this.textures.clear();
    gl.deleteBuffer(this.quadBuffer);
    gl.deleteVertexArray(this.backgroundVao);
    gl.deleteVertexArray(this.layerVao);
    gl.deleteProgram(this.backgroundProgram);
    gl.deleteProgram(this.layerProgram);
  }
}
