/**
 * Cursor vision fallback.
 *
 * When the screen is recorded with `cursor: 'always'` the pointer is baked into
 * the frames. This module finds it: frame differencing proposes candidate
 * regions, then a small set of arrow/pointer/I-beam silhouettes is matched at
 * several scales with normalized cross-correlation. Everything runs on
 * downscaled grayscale frames inside a Worker (~30 fps), never on the render
 * thread.
 *
 * The detector is deliberately conservative. On unfamiliar cursor themes it
 * returns fewer samples rather than wrong ones; the relative-delta fusion can
 * coast between measurements.
 */

import type { CursorShape } from './types';

export interface FrameLike {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

export interface GrayFrame {
  data: Float32Array;
  width: number;
  height: number;
  /** Downscale factor applied to the input frame. */
  factor: number;
}

export interface CursorDetection {
  /** Normalized (0..1) position of the cursor hotspot in the full frame. */
  x: number;
  y: number;
  shape: CursorShape;
  confidence: number;
  /** Matched template scale relative to the 16 px base sprite. */
  scale: number;
}

export interface CursorVisionOptions {
  /** Longest edge of the working grayscale frame. */
  maxWidth?: number;
  minConfidence?: number;
  diffThreshold?: number;
  minArea?: number;
  maxCandidates?: number;
  searchRadius?: number;
}

const DEFAULT_MAX_WIDTH = 960;
const DEFAULT_MIN_CONFIDENCE = 0.55;
const DEFAULT_DIFF_THRESHOLD = 14;
const DEFAULT_MIN_AREA = 4;
const DEFAULT_MAX_CANDIDATES = 4;
const DEFAULT_SEARCH_RADIUS = 12;

/** 16×16 silhouettes: `.` transparent, `#` white fill, `X` dark outline. */
const ART: Record<'arrow' | 'pointer' | 'text', readonly string[]> = {
  arrow: [
    'X...............',
    'XX..............',
    'X#X.............',
    'X##X............',
    'X###X...........',
    'X####X..........',
    'X#####X.........',
    'X######X........',
    'X#######X.......',
    'X########X......',
    'X#########X.....',
    'X######XXXXX....',
    'X####X..X.......',
    'X###X...X.......',
    'X##X....X.......',
    'XX......X.......',
  ],
  pointer: [
    '....XX..........',
    '...X##X.........',
    '...X##X.........',
    '...X##X.........',
    '...X##X.........',
    '...X##X.........',
    '...X##XXXX......',
    '...X##X##XX.....',
    'X..X##X####X....',
    'XX.X#######X....',
    'X#XX#######X....',
    '.X##########X...',
    '..X#########X...',
    '...X########X...',
    '....XXXXXXXX....',
    '................',
  ],
  text: [
    'X..X............',
    'X..X............',
    '.XX.............',
    '.XX.............',
    '..X.............',
    '..X.............',
    '..X.............',
    '..X.............',
    '..X.............',
    '..X.............',
    '..X.............',
    '.XX.............',
    '.XX.............',
    'X..X............',
    'X..X............',
    '................',
  ],
};

const HOTSPOTS: Record<'arrow' | 'pointer' | 'text', readonly [number, number]> = {
  arrow: [0.04, 0.04],
  pointer: [0.3, 0.04],
  text: [0.5, 0.5],
};

const SHAPE_KEY: Record<CursorShape, 'arrow' | 'pointer' | 'text' | null> = {
  arrow: 'arrow',
  pointer: 'pointer',
  text: 'text',
  grab: 'pointer',
  grabbing: 'pointer',
  crosshair: 'text',
  other: null,
};

interface Template {
  shape: CursorShape;
  base: 'arrow' | 'pointer' | 'text';
  size: number;
  scale: number;
  values: Float32Array;
  coords: Int32Array;
  sum: number;
  sumSq: number;
}

function artPixel(art: readonly string[], x: number, y: number): number {
  const row = art[y] ?? '';
  const cell = row[x] ?? '.';
  if (cell === '#') return 235;
  if (cell === 'X') return 25;
  return -1;
}

function buildTemplate(
  shape: CursorShape,
  base: 'arrow' | 'pointer' | 'text',
  scale: number,
): Template {
  const size = Math.max(8, Math.round(16 * scale));
  const values = new Float32Array(size * size);
  const coords: number[] = [];
  let sum = 0;
  let sumSq = 0;
  const art = ART[base];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(15, Math.floor((x * 16) / size));
      const sy = Math.min(15, Math.floor((y * 16) / size));
      const value = artPixel(art, sx, sy);
      if (value < 0) continue;
      values[y * size + x] = value;
      coords.push(x, y);
      sum += value;
      sumSq += value * value;
    }
  }
  return {
    shape,
    base,
    size,
    scale,
    values,
    coords: Int32Array.from(coords),
    sum,
    sumSq,
  };
}

const SHAPES: CursorShape[] = ['arrow', 'pointer', 'text'];
const SCALES = [0.75, 1, 1.6] as const;

const TEMPLATES: Template[] = SHAPES.flatMap((shape) => {
  const base = SHAPE_KEY[shape];
  if (!base) return [];
  return SCALES.map((scale) => buildTemplate(shape, base, scale));
});

/** Rasterize a cursor silhouette; exported for tests and tooling. */
export function buildCursorMask(shape: CursorShape, size = 16): Uint8Array {
  const base = SHAPE_KEY[shape] ?? 'arrow';
  const art = ART[base];
  const out = new Uint8Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const sx = Math.min(15, Math.floor((x * 16) / size));
      const sy = Math.min(15, Math.floor((y * 16) / size));
      const value = artPixel(art, sx, sy);
      out[y * size + x] = Math.max(0, value);
    }
  }
  return out;
}

/** Downsample RGBA to a grayscale working frame. */
export function toGray(frame: FrameLike, maxWidth = DEFAULT_MAX_WIDTH): GrayFrame {
  if (frame.width <= 0 || frame.height <= 0) {
    return { data: new Float32Array(0), width: 0, height: 0, factor: 1 };
  }
  const factor = Math.max(1, Math.ceil(frame.width / Math.max(1, maxWidth)));
  const width = Math.floor(frame.width / factor);
  const height = Math.floor(frame.height / factor);
  const data = new Float32Array(width * height);
  const source = frame.data;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let total = 0;
      let count = 0;
      for (let oy = 0; oy < factor; oy += 1) {
        const sy = y * factor + oy;
        if (sy >= frame.height) break;
        for (let ox = 0; ox < factor; ox += 1) {
          const sx = x * factor + ox;
          if (sx >= frame.width) break;
          const index = (sy * frame.width + sx) * 4;
          const r = source[index] ?? 0;
          const g = source[index + 1] ?? 0;
          const b = source[index + 2] ?? 0;
          total += 0.299 * r + 0.587 * g + 0.114 * b;
          count += 1;
        }
      }
      data[y * width + x] = count > 0 ? total / count : 0;
    }
  }
  return { data, width, height, factor };
}

function scoreAt(gray: GrayFrame, template: Template, left: number, top: number): number {
  const { size, values, coords, sum, sumSq } = template;
  if (left < 0 || top < 0 || left + size > gray.width || top + size > gray.height) return -1;
  const count = coords.length / 2;
  let frameSum = 0;
  let frameSumSq = 0;
  let dot = 0;
  for (let i = 0; i < coords.length; i += 2) {
    const tx = coords[i] ?? 0;
    const ty = coords[i + 1] ?? 0;
    const value = gray.data[(top + ty) * gray.width + left + tx] ?? 0;
    frameSum += value;
    frameSumSq += value * value;
    dot += value * (values[ty * size + tx] ?? 0);
  }
  const frameVar = count * frameSumSq - frameSum * frameSum;
  const templateVar = count * sumSq - sum * sum;
  if (frameVar <= 1e-6 || templateVar <= 1e-6) return -1;
  return (count * dot - frameSum * sum) / Math.sqrt(frameVar * templateVar);
}

interface Center {
  x: number;
  y: number;
}

function componentCenters(
  previous: GrayFrame,
  current: GrayFrame,
  threshold: number,
  minArea: number,
  maxCandidates: number,
): Center[] {
  if (previous.width !== current.width || previous.height !== current.height) return [];
  const { width, height } = current;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) {
    const delta = Math.abs((current.data[i] ?? 0) - (previous.data[i] ?? 0));
    mask[i] = delta > threshold ? 1 : 0;
  }
  const centers: Center[] = [];
  const stack: number[] = [];
  for (let start = 0; start < mask.length; start += 1) {
    if (mask[start] !== 1) continue;
    mask[start] = 2;
    stack.length = 0;
    stack.push(start);
    let area = 0;
    let sumX = 0;
    let sumY = 0;
    while (stack.length > 0) {
      const index = stack.pop() ?? 0;
      const x = index % width;
      const y = Math.floor(index / width);
      area += 1;
      sumX += x;
      sumY += y;
      if (area > width * height * 0.25) break;
      if (x > 0 && mask[index - 1] === 1) {
        mask[index - 1] = 2;
        stack.push(index - 1);
      }
      if (x + 1 < width && mask[index + 1] === 1) {
        mask[index + 1] = 2;
        stack.push(index + 1);
      }
      if (y > 0 && mask[index - width] === 1) {
        mask[index - width] = 2;
        stack.push(index - width);
      }
      if (y + 1 < height && mask[index + width] === 1) {
        mask[index + width] = 2;
        stack.push(index + width);
      }
    }
    if (area >= minArea) {
      centers.push({ x: sumX / area, y: sumY / area });
    }
  }
  centers.sort((a, b) => {
    const da = (a.x - width / 2) ** 2 + (a.y - height / 2) ** 2;
    const db = (b.x - width / 2) ** 2 + (b.y - height / 2) ** 2;
    return da - db;
  });
  return centers.slice(0, maxCandidates);
}

function search(
  gray: GrayFrame,
  centers: readonly Center[],
  radius: number,
): { detection: CursorDetection; score: number } | null {
  let best: {
    detection: CursorDetection;
    score: number;
    template: Template;
    left: number;
    top: number;
  } | null = null;
  for (const center of centers) {
    for (const template of TEMPLATES) {
      const baseLeft = Math.round(center.x - template.size / 2);
      const baseTop = Math.round(center.y - template.size / 2);
      for (let oy = -radius; oy <= radius; oy += 1) {
        for (let ox = -radius; ox <= radius; ox += 1) {
          const left = baseLeft + ox;
          const top = baseTop + oy;
          const score = scoreAt(gray, template, left, top);
          if (!best || score > best.score) {
            best = {
              score,
              template,
              left,
              top,
              detection: {
                x: 0,
                y: 0,
                shape: template.shape,
                confidence: 0,
                scale: template.scale,
              },
            };
          }
        }
      }
    }
  }
  if (!best) return null;

  // Refine the winning template at single-pixel resolution.
  const winner = best;
  for (let oy = -2; oy <= 2; oy += 1) {
    for (let ox = -2; ox <= 2; ox += 1) {
      const left = winner.left + ox;
      const top = winner.top + oy;
      const score = scoreAt(gray, winner.template, left, top);
      if (score > best.score) {
        best = { ...winner, score, left, top };
      }
    }
  }

  const hotspot = HOTSPOTS[best.template.base];
  const detection: CursorDetection = {
    x: (best.left + hotspot[0] * best.template.size) / gray.width,
    y: (best.top + hotspot[1] * best.template.size) / gray.height,
    shape: best.template.shape,
    confidence: Math.max(0, best.score),
    scale: best.template.scale,
  };
  return { detection, score: best.score };
}

/** Cheap whole-frame pass used only when there is no motion to propose candidates. */
function coarseCenters(gray: GrayFrame): Center[] {
  const templates = TEMPLATES.filter((item) => item.scale === 1);
  const centers: Center[] = [];
  const step = 4;
  for (const template of templates) {
    let best = 0.25;
    let bestCenter: Center | null = null;
    for (let top = 0; top + template.size <= gray.height; top += step) {
      for (let left = 0; left + template.size <= gray.width; left += step) {
        const score = scoreAt(gray, template, left, top);
        if (score > best) {
          best = score;
          bestCenter = { x: left + template.size / 2, y: top + template.size / 2 };
        }
      }
    }
    if (bestCenter) centers.push(bestCenter);
  }
  return centers;
}

/**
 * Find the cursor in a frame. `previous` is only used to propose candidates;
 * pass null on the first frame.
 */
export function detectCursor(
  frame: FrameLike,
  previous: FrameLike | null,
  options: CursorVisionOptions = {},
): CursorDetection | null {
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const threshold = options.diffThreshold ?? DEFAULT_DIFF_THRESHOLD;
  const minArea = options.minArea ?? DEFAULT_MIN_AREA;
  const maxCandidates = options.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  const radius = options.searchRadius ?? DEFAULT_SEARCH_RADIUS;
  const minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;

  const current = toGray(frame, maxWidth);
  if (current.width < 32 || current.height < 32) return null;
  const previousGray = previous ? toGray(previous, maxWidth) : null;
  let centers = previousGray
    ? componentCenters(previousGray, current, threshold, minArea, maxCandidates)
    : [];
  if (centers.length === 0) centers = coarseCenters(current);

  const best = search(current, centers, radius);
  if (!best || best.detection.confidence < minConfidence) return null;
  return best.detection;
}

/** Stateful wrapper used by the Worker. */
export class CursorDetector {
  private previous: GrayFrame | null = null;
  private last: CursorDetection | null = null;
  private readonly maxWidth: number;
  private readonly minConfidence: number;

  constructor(options: CursorVisionOptions = {}) {
    this.maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
    this.minConfidence = options.minConfidence ?? DEFAULT_MIN_CONFIDENCE;
  }

  detect(frame: FrameLike): CursorDetection | null {
    const current = toGray(frame, this.maxWidth);
    if (current.width < 32 || current.height < 32) return null;
    let centers: Center[] = [];
    if (this.previous && this.previous.width === current.width) {
      centers = componentCenters(
        this.previous,
        current,
        DEFAULT_DIFF_THRESHOLD,
        DEFAULT_MIN_AREA,
        4,
      );
    }
    if (this.last) {
      centers.push({
        x: this.last.x * current.width,
        y: this.last.y * current.height,
      });
    }
    if (centers.length === 0) centers = coarseCenters(current);

    const best = search(current, centers, DEFAULT_SEARCH_RADIUS);
    this.previous = current;
    if (!best || best.detection.confidence < this.minConfidence) return null;
    this.last = best.detection;
    return best.detection;
  }

  reset(): void {
    this.previous = null;
    this.last = null;
  }
}

export interface VisionTrackerOptions {
  maxFps?: number;
  maxWidth?: number;
}

export interface CursorVisionTracker {
  readonly available: boolean;
  push(frame: FrameLike, timeMs: number): void;
  samples(): { t: number; x: number; y: number; confidence: number; shape: CursorShape }[];
  dispose(): void;
}

/**
 * Main-thread facade over the Worker. Frames are throttled to `maxFps` and
 * dropped while the Worker is busy, so recording never queues work.
 */
export function createCursorVisionTracker(options: VisionTrackerOptions = {}): CursorVisionTracker {
  const maxFps = options.maxFps ?? 30;
  const maxWidth = options.maxWidth ?? DEFAULT_MAX_WIDTH;
  const samples: { t: number; x: number; y: number; confidence: number; shape: CursorShape }[] = [];
  let worker: Worker | null = null;
  let lastPush = Number.NEGATIVE_INFINITY;
  let pending = false;

  try {
    if (typeof Worker !== 'undefined') {
      worker = new Worker(new URL('./cursorVisionWorker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = (event: MessageEvent<unknown>) => {
        pending = false;
        const payload = event.data;
        if (typeof payload !== 'object' || payload === null) return;
        const message = payload as {
          t?: unknown;
          detection?: {
            x?: unknown;
            y?: unknown;
            confidence?: unknown;
            shape?: unknown;
          } | null;
        };
        if (typeof message.t !== 'number' || !message.detection) return;
        const detection = message.detection;
        if (
          typeof detection.x !== 'number' ||
          typeof detection.y !== 'number' ||
          typeof detection.confidence !== 'number'
        ) {
          return;
        }
        const shape: CursorShape =
          detection.shape === 'arrow' || detection.shape === 'pointer' || detection.shape === 'text'
            ? detection.shape
            : 'other';
        samples.push({
          t: message.t,
          x: detection.x,
          y: detection.y,
          confidence: detection.confidence,
          shape,
        });
        if (samples.length > 100_000) samples.splice(0, samples.length - 100_000);
      };
      worker.onerror = () => {
        worker = null;
        pending = false;
      };
    }
  } catch {
    worker = null;
  }

  return {
    get available() {
      return worker !== null;
    },
    push(frame, timeMs) {
      if (!worker || pending) return;
      const t = timeMs / 1000;
      if (t - lastPush < 1 / maxFps) return;
      lastPush = t;
      pending = true;
      const copy = new Uint8ClampedArray(frame.data);
      worker.postMessage(
        { t, frame: { data: copy, width: frame.width, height: frame.height }, maxWidth },
        [copy.buffer],
      );
    },
    samples() {
      return samples.slice();
    },
    dispose() {
      worker?.terminate();
      worker = null;
    },
  };
}
