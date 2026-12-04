import { DEFAULT_MASK_SMOOTHING } from './maskMath';
import type { MatteWorkerRequest, MatteWorkerResponse } from './messages';
import type { Mask, MatteOptions, MatteProcessor, MatteSource } from './types';

const DEFAULT_MAX_FPS = 24;
const DEFAULT_MAX_INPUT_WIDTH = 512;

interface PendingFrame {
  resolve: (mask: Mask) => void;
  reject: (error: Error) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Create a webcam matte processor. The MediaPipe runtime and model load lazily
 * in a worker, so the main bundle stays small and the render loop free. The WASM
 * runtime ships with the app; the 16 MB tflite is downloaded once into Cache
 * Storage (validated) and reused offline.
 *
 * `process()` transfers ownership of the frame to the worker, which closes it
 * after segmentation. Clone a VideoFrame first if the renderer still needs it.
 */
export async function createMatteProcessor(options: MatteOptions = {}): Promise<MatteProcessor> {
  const maxFps = clamp(options.maxFps ?? DEFAULT_MAX_FPS, 1, 60);
  const offline = options.offline ?? false;
  const minIntervalMs = 1000 / maxFps;
  const smoothing = {
    smoothing: options.smoothing ?? DEFAULT_MASK_SMOOTHING.smoothing,
    feather: options.feather ?? DEFAULT_MASK_SMOOTHING.feather,
    threshold: options.threshold ?? DEFAULT_MASK_SMOOTHING.threshold,
    softness: options.softness ?? DEFAULT_MASK_SMOOTHING.softness,
  };

  const workerModule = await import('./workers/matte.worker?worker&url');
  // A module worker is required by MediaPipe's ESM/SIMD loader. The bundled
  // worker is an IIFE, which is valid as a module too.
  const worker = new Worker(workerModule.default, { type: 'module', name: 'ezdit-matte' });
  const pending = new Map<number, PendingFrame>();
  let nextId = 1;
  let disposed = false;
  let lastMask: Mask | null = null;
  let lastProcessedMs = Number.NEGATIVE_INFINITY;

  const ready = new Promise<void>((resolve, reject) => {
    worker.onmessage = (event: MessageEvent<MatteWorkerResponse>) => {
      const message = event.data;
      switch (message.type) {
        case 'ready': {
          resolve();
          return;
        }
        case 'result': {
          const frame = pending.get(message.id);
          pending.delete(message.id);
          lastMask = message.mask;
          frame?.resolve(message.mask);
          return;
        }
        case 'error': {
          const error = new Error(message.message);
          if (message.id === undefined) {
            for (const frame of pending.values()) frame.reject(error);
            pending.clear();
            reject(error);
          } else {
            const frame = pending.get(message.id);
            pending.delete(message.id);
            frame?.reject(error);
          }
          return;
        }
      }
    };
  });

  worker.onerror = (event) => {
    const error = new Error(
      event.message || 'The webcam matte worker crashed. Reload the page and try again.',
    );
    for (const frame of pending.values()) frame.reject(error);
    pending.clear();
  };

  const init: MatteWorkerRequest = {
    type: 'init',
    // Both assets are bundled with the app; explicit paths are for self-hosting.
    ...(options.wasmPath ? { wasmPath: options.wasmPath } : {}),
    ...(options.modelPath ? { modelPath: options.modelPath } : {}),
    delegate: options.delegate ?? 'GPU',
    maxInputWidth: options.maxInputWidth ?? DEFAULT_MAX_INPUT_WIDTH,
    smoothing,
  };
  worker.postMessage(init);

  try {
    await ready;
  } catch (error) {
    worker.terminate();
    throw error;
  }

  return {
    async process(source: MatteSource, time: number): Promise<Mask> {
      if (disposed) throw new Error('The matte processor has been disposed.');
      const timeMs = Number.isFinite(time) ? Math.round(time * 1000) : 0;

      if (
        !offline &&
        lastMask &&
        timeMs >= lastProcessedMs &&
        timeMs - lastProcessedMs < minIntervalMs
      ) {
        return lastMask;
      }
      lastProcessedMs = timeMs;

      const id = nextId;
      nextId += 1;
      const mask = await new Promise<Mask>((resolve, reject) => {
        pending.set(id, { resolve, reject });
        const message: MatteWorkerRequest = {
          type: 'frame',
          id,
          frame: source,
          timestampMs: timeMs,
        };
        try {
          worker.postMessage(message, [source as unknown as Transferable]);
        } catch (error) {
          pending.delete(id);
          reject(
            error instanceof Error
              ? error
              : new Error('Could not send the frame to the matte worker.'),
          );
        }
      });

      lastMask = mask;
      return mask;
    },

    dispose(): void {
      if (disposed) return;
      disposed = true;
      const error = new Error('The matte processor was disposed.');
      for (const frame of pending.values()) frame.reject(error);
      pending.clear();
      const message: MatteWorkerRequest = { type: 'dispose' };
      try {
        worker.postMessage(message);
      } catch {
        // Already gone.
      }
      worker.terminate();
      lastMask = null;
    },
  };
}
