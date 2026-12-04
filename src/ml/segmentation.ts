import { ImageSegmenter } from '@mediapipe/tasks-vision';
import { mediapipeWasmFileset } from './mediapipeAssets';
import { readModelFile } from './models';

export interface WebcamMatte {
  width: number;
  height: number;
  /** Confidence that each pixel belongs to the person, 0..1. */
  alpha: Float32Array;
}

export interface WebcamSegmenter {
  segment(video: HTMLVideoElement, timestampMs: number): WebcamMatte | null;
  close(): void;
}

export interface WebcamSegmenterOptions {
  /** Self-hosted wasm base; omitted uses the asset bundled with the app. */
  wasmPath?: string;
  /** Self-hosted model base; omitted uses the cached registry download. */
  modelPath?: string;
}

/**
 * On-device person segmentation for the webcam layer. The model comes from the
 * offline cache (installed once with `downloadModel`) and the wasm runtime is
 * bundled with the app, so this works offline and under COEP.
 */
export async function createWebcamSegmenter(
  options: WebcamSegmenterOptions = {},
): Promise<WebcamSegmenter> {
  const fileset = mediapipeWasmFileset({ wasmPath: options.wasmPath });
  const modelBuffer = await readModelFile(
    'matte-selfie-multiclass',
    'selfie_multiclass_256x256.tflite',
  );
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetBuffer: new Uint8Array(modelBuffer), delegate: 'GPU' },
    runningMode: 'VIDEO',
    outputCategoryMask: false,
    outputConfidenceMasks: true,
  });

  return {
    segment(video, timestampMs) {
      const result = segmenter.segmentForVideo(video, timestampMs);
      const mask = result.confidenceMasks?.[0];
      if (!mask) {
        result.close();
        return null;
      }
      const alpha = mask.getAsFloat32Array();
      const width = mask.width;
      const height = mask.height;
      result.close();
      return { width, height, alpha };
    },
    close() {
      segmenter.close();
    },
  };
}
