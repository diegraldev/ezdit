import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';
import { publicAsset } from '@/app/assetUrl';

const WASM_PATH = publicAsset('models/mediapipe/wasm');
const MODEL_PATH = publicAsset('models/mediapipe/selfie_multiclass_256x256.tflite');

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

/**
 * On-device person segmentation for the webcam layer. The model and WASM runtime
 * are self-hosted under /public/models so the app works offline and under COEP.
 */
export async function createWebcamSegmenter(): Promise<WebcamSegmenter> {
  const fileset = await FilesetResolver.forVisionTasks(WASM_PATH);
  const segmenter = await ImageSegmenter.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'GPU' },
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
