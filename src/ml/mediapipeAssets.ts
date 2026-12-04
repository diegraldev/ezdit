/**
 * MediaPipe's wasm runtime is versioned with the npm package, so it is bundled
 * as an asset instead of copied into `public/models` (which is git-ignored and
 * absent from a deployed build). That keeps the loader and binary same-origin
 * under COEP, hashed, and free of SPA-fallback surprises.
 *
 * The worker still accepts explicit paths for self-hosted deployments.
 */
import loaderUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.js?url';
import wasmUrl from '@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url';
import { absoluteUrl } from './models';

/** Structural copy of MediaPipe's non-exported `WasmFileset`. */
export interface MediapipeWasmFileset {
  wasmLoaderPath: string;
  wasmBinaryPath: string;
}

export interface MediapipeAssetOverrides {
  /** Base directory of a self-hosted `vision_wasm_module_internal.{js,wasm}` pair. */
  wasmPath?: string;
  loaderPath?: string;
  binaryPath?: string;
}

/** Loader and binary URLs for `FilesetResolver.forVisionTasks(path, true)` output. */
export function mediapipeWasmFileset(
  overrides: MediapipeAssetOverrides = {},
): MediapipeWasmFileset {
  const base = overrides.wasmPath?.replace(/\/+$/, '');
  const loaderPath =
    overrides.loaderPath ?? (base ? `${base}/vision_wasm_module_internal.js` : loaderUrl);
  const binaryPath =
    overrides.binaryPath ?? (base ? `${base}/vision_wasm_module_internal.wasm` : wasmUrl);
  return {
    wasmLoaderPath: absoluteUrl(loaderPath),
    wasmBinaryPath: absoluteUrl(binaryPath),
  };
}
