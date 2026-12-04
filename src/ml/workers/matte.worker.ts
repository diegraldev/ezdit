import type { ImageSegmenter } from '@mediapipe/tasks-vision';
import { MaskSmoother, personAlphaFromMasks } from '../maskMath';
import type { MatteWorkerRequest, MatteWorkerResponse } from '../messages';
import { fetchModelAsset, installModelCacheInterceptor, MODEL_CACHE } from '../models';
import { errorMessage, workerScope } from '../workerScope';

const scope = workerScope();

// MediaPipe fetches its model and WASM itself; serve them from Cache Storage so
// the matte keeps working offline after the user downloaded the model.
installModelCacheInterceptor(MODEL_CACHE);

let segmenter: ImageSegmenter | null = null;
let smoother = new MaskSmoother();
let canvas: OffscreenCanvas | null = null;
let context: OffscreenCanvasRenderingContext2D | null = null;
let maxInputWidth = 512;
let lastTimestamp = 0;
let initPromise: Promise<void> | null = null;

function respond(message: MatteWorkerResponse, transfer?: Transferable[]) {
  scope.postMessage(message, transfer);
}

function ensureCanvas(width: number, height: number): OffscreenCanvas {
  if (!canvas || canvas.width !== width || canvas.height !== height) {
    canvas = new OffscreenCanvas(width, height);
    context = canvas.getContext('2d', { alpha: false });
  }
  if (!context) throw new Error('2D canvas is unavailable in this worker.');
  return canvas;
}

function drawFrame(frame: VideoFrame | ImageBitmap): OffscreenCanvas {
  const sourceWidth = 'displayWidth' in frame ? frame.displayWidth : frame.width;
  const sourceHeight = 'displayHeight' in frame ? frame.displayHeight : frame.height;
  const scale = Math.min(1, maxInputWidth / Math.max(1, sourceWidth));
  const width = Math.max(2, Math.round(sourceWidth * scale));
  const height = Math.max(2, Math.round(sourceHeight * scale));
  const target = ensureCanvas(width, height);
  context?.drawImage(frame, 0, 0, width, height);
  return target;
}

async function init(message: Extract<MatteWorkerRequest, { type: 'init' }>): Promise<void> {
  maxInputWidth = Math.max(64, Math.min(1024, message.maxInputWidth));
  smoother = new MaskSmoother(message.smoothing);

  const { FilesetResolver, ImageSegmenter: Segmenter } = await import('@mediapipe/tasks-vision');
  // `true` selects the ESM/SIMD loader, which works in the module worker without
  // importScripts (MediaPipe's classic loader relies on self.ModuleFactory).
  const fileset = await FilesetResolver.forVisionTasks(message.wasmPath, true);
  const modelBuffer = await fetchModelAsset(message.modelPath, { cacheName: MODEL_CACHE });
  segmenter = await Segmenter.createFromOptions(fileset, {
    baseOptions: {
      modelAssetBuffer: new Uint8Array(modelBuffer),
      delegate: message.delegate,
    },
    runningMode: 'VIDEO',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });
}

function processFrame(id: number, frame: VideoFrame | ImageBitmap, timestampMs: number): void {
  try {
    if (!segmenter) throw new Error('Segmenter is not initialised.');
    const source = drawFrame(frame);
    lastTimestamp = Math.max(lastTimestamp + 1, Math.round(timestampMs));
    const result = segmenter.segmentForVideo(source, lastTimestamp);
    try {
      const masks = result.confidenceMasks ?? [];
      const person = personAlphaFromMasks(
        masks.map((mask) => mask.getAsFloat32Array()),
        0,
      );
      const width = masks[0]?.width ?? 0;
      const height = masks[0]?.height ?? 0;
      const smoothed = smoother.apply({ width, height, alpha: person });
      const mask = { ...smoothed, timestamp: timestampMs / 1000 };
      respond({ type: 'result', id, mask }, [mask.alpha.buffer]);
    } finally {
      result.close();
    }
  } catch (error) {
    respond({
      type: 'error',
      id,
      message: errorMessage(
        error,
        'Webcam matte failed on this frame. The model may still be loading or the GPU context was lost.',
      ),
    });
  } finally {
    frame.close();
  }
}

async function handle(message: MatteWorkerRequest): Promise<void> {
  switch (message.type) {
    case 'init': {
      initPromise = init(message)
        .then(() => respond({ type: 'ready' }))
        .catch((error: unknown) => {
          respond({
            type: 'error',
            message: errorMessage(
              error,
              'The webcam matte model could not be loaded. Add the files under public/models/mediapipe (see public/models/README.md).',
            ),
          });
        });
      return;
    }
    case 'frame': {
      await initPromise;
      processFrame(message.id, message.frame, message.timestampMs);
      return;
    }
    case 'dispose': {
      segmenter?.close();
      segmenter = null;
      smoother.reset();
      canvas = null;
      context = null;
      scope.close();
      return;
    }
  }
}

scope.addEventListener('message', (event) => {
  const message = event.data as MatteWorkerRequest;
  if (!message || typeof message !== 'object' || !('type' in message)) return;
  void handle(message);
});
