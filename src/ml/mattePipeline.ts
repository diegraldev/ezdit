import type { FrameLeaseLike, MatteFrame, MatteSource } from '@/engine/render/types';
import type { Clip, Project } from '@/state/schema';
import { clamp01, maskToUint8 } from './maskMath';
import type { MatteSource as MatteInput } from './types';

/** Default sampling rate and memory budget for a prepared webcam matte. */
export const DEFAULT_MATTE_FPS = 24;
export const DEFAULT_MATTE_MAX_BYTES = 64 * 1024 * 1024;
export const DEFAULT_MATTE_MASK_WIDTH = 256;
/** Masks below this width lose too much silhouette detail for a 1080p frame. */
export const MIN_MATTE_MASK_WIDTH = 64;
export const MAX_MATTE_MASK_WIDTH = 512;

/**
 * Structural subset of WS-2 `FrameProvider`. `getFrameLease` is enough to decode
 * sampled frames without owning the cache or holding whole videos in memory.
 */
export interface MatteFrameProvider {
  getFrameLease(
    assetId: string,
    sourceTime: number,
    options?: { signal?: AbortSignal },
  ): Promise<FrameLeaseLike>;
}

export type MattePhase = 'preparing' | 'ready';

export interface MatteProgress {
  clipId: string;
  phase: MattePhase;
  /** Frames finished so far. */
  completed: number;
  total: number;
  /** `0..1` for this clip. */
  progress: number;
  message?: string;
}

export interface PrepareWebcamMatteOptions {
  /** Sample rate before the memory budget clamps it. Defaults to 24. */
  fps?: number;
  /** Edge softness mirrored from `effects.matteSoftness`; also seeds mask feathering. */
  softness?: number;
  signal?: AbortSignal;
  onProgress?: (progress: MatteProgress) => void;
  /** Hard cap for this clip's alpha cache. Defaults to 64 MiB. */
  maxBytes?: number;
  /** Longest side of the stored alpha mask. Defaults to 256. */
  maxMaskWidth?: number;
  /** Frames are downscaled to this width before MediaPipe inference. */
  maxInputWidth?: number;
  delegate?: 'GPU' | 'CPU';
  smoothing?: {
    smoothing?: number;
    feather?: number;
    threshold?: number;
    softness?: number;
  };
}

export interface PreparedMatte {
  clipId: string;
  /** Stored alpha dimensions (the first frame's dimensions). */
  width: number;
  height: number;
  /** Effective samples per source second after the memory budget. */
  fps: number;
  /** First source time covered by the cache. */
  firstSourceTime: number;
  frames: readonly MatteFrame[];
  /** Nearest sample for a source time; `null` outside/empty. */
  frameAt(sourceTime: number): MatteFrame | null;
  /** Ready-to-pass `RenderOptions.matteSource` for this clip only. */
  source: MatteSource;
}

export interface MattePlan {
  fps: number;
  count: number;
  maxFrames: number;
}

/**
 * Choose the effective sample rate so `count * bytesPerFrame <= maxBytes`.
 * A long clip degrades its mask rate instead of growing memory without bound.
 */
export function planMatteSamples(
  duration: number,
  desiredFps: number,
  bytesPerFrame: number,
  maxBytes: number,
): MattePlan {
  const seconds = Math.max(0, Number.isFinite(duration) ? duration : 0);
  const bytes = Math.max(1, Math.floor(bytesPerFrame));
  const budget = Math.max(bytes, Math.floor(maxBytes));
  const maxFrames = Math.max(1, Math.floor(budget / bytes));
  if (seconds <= 0) return { fps: 0, count: 0, maxFrames };
  const desired = Math.min(60, Math.max(0.5, desiredFps));
  const count = Math.max(1, Math.min(maxFrames, Math.floor(seconds * desired)));
  return { fps: count / seconds, count, maxFrames };
}

/** Nearest sample index for a source time. */
export function matteSampleIndex(
  sourceTime: number,
  firstSourceTime: number,
  fps: number,
  count: number,
): number {
  if (!(fps > 0) || count <= 0) return -1;
  const index = Math.round((sourceTime - firstSourceTime) * fps);
  if (!Number.isFinite(index)) return 0;
  if (index < 0) return 0;
  if (index >= count) return count - 1;
  return index;
}

export interface DownsampledAlpha {
  width: number;
  height: number;
  alpha: Uint8Array;
}

/** Area-average a float confidence mask into a smaller 8-bit alpha buffer. */
export function downsampleAlpha(
  alpha: Float32Array,
  width: number,
  height: number,
  maxWidth: number,
): DownsampledAlpha {
  const sourceWidth = Math.max(1, Math.floor(width));
  const sourceHeight = Math.max(1, Math.floor(height));
  const targetWidth = Math.max(1, Math.min(sourceWidth, Math.floor(Math.max(1, maxWidth))));

  if (targetWidth >= sourceWidth) {
    return { width: sourceWidth, height: sourceHeight, alpha: maskToUint8(alpha) };
  }

  const targetHeight = Math.max(1, Math.round((sourceHeight * targetWidth) / sourceWidth));
  const data = new Uint8Array(targetWidth * targetHeight);

  for (let ty = 0; ty < targetHeight; ty += 1) {
    const y0 = Math.floor((ty * sourceHeight) / targetHeight);
    const y1 = Math.max(y0 + 1, Math.floor(((ty + 1) * sourceHeight) / targetHeight));
    for (let tx = 0; tx < targetWidth; tx += 1) {
      const x0 = Math.floor((tx * sourceWidth) / targetWidth);
      const x1 = Math.max(x0 + 1, Math.floor(((tx + 1) * sourceWidth) / targetWidth));
      let sum = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < sourceHeight; y += 1) {
        const row = y * sourceWidth;
        for (let x = x0; x < x1 && x < sourceWidth; x += 1) {
          sum += clamp01(alpha[row + x] ?? 0);
          count += 1;
        }
      }
      const value = count > 0 ? sum / count : 0;
      data[ty * targetWidth + tx] = Math.round(clamp01(value) * 255);
    }
  }

  return { width: targetWidth, height: targetHeight, alpha: data };
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error
    ? (error as { name?: unknown }).name === 'AbortError'
    : false;
}

async function cloneFrame(image: VideoFrame | ImageBitmap): Promise<MatteInput> {
  if (typeof VideoFrame !== 'undefined' && image instanceof VideoFrame) {
    return image.clone();
  }
  if (typeof createImageBitmap === 'function') {
    return createImageBitmap(image);
  }
  throw new Error('Could not clone the webcam frame for the matte processor.');
}

function emptyMatte(clip: Clip, fps = 0): PreparedMatte {
  const frames: MatteFrame[] = [];
  return {
    clipId: clip.id,
    width: 0,
    height: 0,
    fps,
    firstSourceTime: clip.sourceIn,
    frames,
    frameAt: () => null,
    source: () => null,
  };
}

/**
 * Decode a webcam clip at a bounded rate, run the WS-8 matte processor and keep
 * a time-indexed 8-bit alpha cache. Every decoded lease is released and every
 * cloned frame is closed by the worker, so the provider cache is never mutated.
 */
export async function prepareWebcamMatte(
  clip: Clip,
  frameProvider: MatteFrameProvider,
  options: PrepareWebcamMatteOptions = {},
): Promise<PreparedMatte> {
  const mediaId = clip.mediaId;
  if (!mediaId) {
    throw new Error(`"${clip.name}" has no media for the webcam matte.`);
  }
  const duration = Math.max(0, clip.duration);
  if (duration <= 0) return emptyMatte(clip);

  const softness = clamp01(options.softness ?? clip.effects.matteSoftness ?? 0.35);
  const desiredFps = Math.min(60, Math.max(0.5, options.fps ?? DEFAULT_MATTE_FPS));
  const maxMaskWidth = Math.min(
    MAX_MATTE_MASK_WIDTH,
    Math.max(MIN_MATTE_MASK_WIDTH, Math.floor(options.maxMaskWidth ?? DEFAULT_MATTE_MASK_WIDTH)),
  );
  const plan = planMatteSamples(
    duration,
    desiredFps,
    maxMaskWidth * maxMaskWidth,
    options.maxBytes ?? DEFAULT_MATTE_MAX_BYTES,
  );

  options.signal?.throwIfAborted();
  const { createMatteProcessor } = await import('./matte');
  const processor = await createMatteProcessor({
    maxInputWidth: options.maxInputWidth ?? 512,
    maxFps: desiredFps,
    offline: true,
    delegate: options.delegate,
    smoothing: options.smoothing?.smoothing,
    feather: options.smoothing?.feather ?? 1 + Math.round(softness * 3),
    threshold: options.smoothing?.threshold,
    softness: options.smoothing?.softness,
  });

  const frames: MatteFrame[] = [];
  let width = 0;
  let height = 0;
  const total = plan.count;

  try {
    for (let index = 0; index < total; index += 1) {
      options.signal?.throwIfAborted();
      const sourceTime = clip.sourceIn + index / plan.fps;
      const lease = await frameProvider.getFrameLease(mediaId, sourceTime, {
        signal: options.signal,
      });
      let input: MatteInput;
      try {
        input = await cloneFrame(lease.image);
      } finally {
        lease.release();
      }

      const mask = await processor.process(input, sourceTime);
      const down = downsampleAlpha(mask.alpha, mask.width, mask.height, maxMaskWidth);
      width = down.width;
      height = down.height;
      frames.push({ width: down.width, height: down.height, alpha: down.alpha });

      options.onProgress?.({
        clipId: clip.id,
        phase: 'preparing',
        completed: index + 1,
        total,
        progress: total > 0 ? (index + 1) / total : 1,
      });
    }
  } finally {
    processor.dispose();
  }
  options.signal?.throwIfAborted();

  const firstSourceTime = clip.sourceIn;
  const prepared: PreparedMatte = {
    clipId: clip.id,
    width,
    height,
    fps: plan.fps,
    firstSourceTime,
    frames,
    frameAt(sourceTime: number): MatteFrame | null {
      const index = matteSampleIndex(sourceTime, firstSourceTime, plan.fps, frames.length);
      return index >= 0 ? (frames[index] ?? null) : null;
    },
    source(clipId: string, sourceTime: number): MatteFrame | null {
      if (clipId !== clip.id) return null;
      return prepared.frameAt(sourceTime);
    },
  };

  options.onProgress?.({
    clipId: clip.id,
    phase: 'ready',
    completed: frames.length,
    total,
    progress: 1,
  });
  return prepared;
}

export interface WebcamMatteControllerOptions
  extends Omit<PrepareWebcamMatteOptions, 'signal' | 'onProgress'> {
  /** Called as each clip advances and when it becomes ready. */
  onProgress?: (progress: MatteProgress) => void;
  /** Called for non-abort preparation failures. The clip keeps rendering unmasked. */
  onError?: (error: unknown, clipId: string) => void;
}

interface MatteJob {
  clip: Clip;
  key: string;
  abort: AbortController;
}

function matteClipKey(clip: Clip): string {
  const softness = clip.effects.matteSoftness ?? 0.35;
  return [
    clip.id,
    clip.mediaId ?? '',
    clip.sourceIn.toFixed(4),
    clip.duration.toFixed(4),
    softness.toFixed(3),
  ].join('|');
}

function webcamMatteClips(project: Project): Clip[] {
  const clips: Clip[] = [];
  for (const track of project.tracks) {
    if (track.kind !== 'video' || track.muted) continue;
    for (const clip of track.clips) {
      if (clip.kind !== 'webcam' || !clip.effects.matte || !clip.mediaId) continue;
      clips.push(clip);
    }
  }
  return clips;
}

/**
 * Background matte preparation for the preview. Call `sync(project)` whenever
 * the document changes (not per frame); the controller prepares one clip at a
 * time, exposes a synchronous `MatteSource`, and never blocks the render loop.
 * Missing masks simply make the compositor draw the unmasked webcam frame.
 */
export class WebcamMatteController {
  private readonly provider: MatteFrameProvider;
  private readonly options: WebcamMatteControllerOptions;
  private readonly caches = new Map<string, PreparedMatte>();
  private readonly keys = new Map<string, string>();
  private readonly aborters = new Map<string, AbortController>();
  private readonly queue: MatteJob[] = [];
  private active: MatteJob | null = null;
  private disposed = false;
  private readonly matteSource: MatteSource = (clipId, sourceTime) =>
    this.caches.get(clipId)?.frameAt(sourceTime) ?? null;

  constructor(provider: MatteFrameProvider, options: WebcamMatteControllerOptions = {}) {
    this.provider = provider;
    this.options = options;
  }

  /** Synchronous source for `RenderOptions.matteSource`. */
  get source(): MatteSource {
    return this.matteSource;
  }

  /** Clips with a ready cache, for debugging/telemetry. */
  get preparedClips(): string[] {
    return [...this.caches.keys()];
  }

  /** Reconcile prepared caches with the project's webcam matte clips. */
  sync(project: Project): void {
    if (this.disposed) return;
    const desired = new Map<string, Clip>();
    for (const clip of webcamMatteClips(project)) desired.set(clip.id, clip);

    for (const clipId of [...this.caches.keys()]) {
      if (!desired.has(clipId)) {
        this.caches.delete(clipId);
        this.keys.delete(clipId);
      }
    }
    for (const clipId of [...this.keys.keys()]) {
      if (!desired.has(clipId)) {
        this.keys.delete(clipId);
        this.aborters.get(clipId)?.abort();
        this.aborters.delete(clipId);
      }
    }
    for (const clipId of [...this.aborters.keys()]) {
      if (!desired.has(clipId)) this.aborters.delete(clipId);
    }

    for (const [clipId, clip] of desired) {
      const key = matteClipKey(clip);
      if (this.keys.get(clipId) === key) continue;
      this.aborters.get(clipId)?.abort();
      this.caches.delete(clipId);
      this.keys.set(clipId, key);
      const abort = new AbortController();
      this.aborters.set(clipId, abort);
      this.queue.push({ clip, key, abort });
    }

    this.pruneQueue();
    this.pump();
  }

  private pruneQueue(): void {
    for (let index = this.queue.length - 1; index >= 0; index -= 1) {
      const job = this.queue[index];
      if (!job) continue;
      if (job.abort.signal.aborted || this.keys.get(job.clip.id) !== job.key) {
        this.queue.splice(index, 1);
      }
    }
  }

  private pump(): void {
    if (this.disposed || this.active) return;
    while (this.queue.length > 0) {
      const job = this.queue.shift();
      if (!job) return;
      if (job.abort.signal.aborted || this.keys.get(job.clip.id) !== job.key) continue;
      this.active = job;
      void this.run(job);
      return;
    }
  }

  private async run(job: MatteJob): Promise<void> {
    try {
      const prepared = await prepareWebcamMatte(job.clip, this.provider, {
        ...this.options,
        signal: job.abort.signal,
        onProgress: (progress) => this.options.onProgress?.(progress),
      });
      if (this.disposed || job.abort.signal.aborted || this.keys.get(job.clip.id) !== job.key) {
        return;
      }
      this.caches.set(job.clip.id, prepared);
    } catch (error) {
      if (!isAbortError(error) && !this.disposed) {
        this.options.onError?.(error, job.clip.id);
      }
    } finally {
      if (this.aborters.get(job.clip.id) === job.abort) {
        this.aborters.delete(job.clip.id);
      }
      this.active = null;
      this.pump();
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const abort of this.aborters.values()) abort.abort();
    this.aborters.clear();
    this.queue.length = 0;
    this.active = null;
    this.caches.clear();
    this.keys.clear();
  }
}

export interface ProjectMattes {
  source: MatteSource;
  caches: readonly PreparedMatte[];
  dispose(): void;
}

/**
 * Offline preparation hook for WS-9. Build this once before the export loop and
 * pass `source` as `RenderOptions.matteSource`:
 *
 * ```ts
 * const mattes = await prepareProjectMattes(project, frameProvider, { signal, onProgress });
 * compositor.render(project, time, frameSource, { matteSource: mattes.source });
 * mattes.dispose();
 * ```
 */
export async function prepareProjectMattes(
  project: Project,
  frameProvider: MatteFrameProvider,
  options: PrepareWebcamMatteOptions = {},
): Promise<ProjectMattes> {
  const clips = webcamMatteClips(project);
  const caches: PreparedMatte[] = [];
  const total = Math.max(1, clips.length);

  for (let index = 0; index < clips.length; index += 1) {
    const clip = clips[index];
    if (!clip) continue;
    options.signal?.throwIfAborted();
    const prepared = await prepareWebcamMatte(clip, frameProvider, {
      ...options,
      onProgress: (progress) => {
        options.onProgress?.({
          ...progress,
          progress: (index + progress.progress) / total,
        });
      },
    });
    caches.push(prepared);
  }

  const byClip = new Map(caches.map((cache) => [cache.clipId, cache]));
  return {
    source: (clipId, sourceTime) => byClip.get(clipId)?.frameAt(sourceTime) ?? null,
    caches,
    dispose(): void {
      byClip.clear();
    },
  };
}
