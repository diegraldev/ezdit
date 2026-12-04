/**
 * Model registry and cache manager. Everything is fetched with progress, stored
 * in Cache Storage (OPFS when the Cache API is unavailable) and served locally
 * afterwards, so segmenting and transcribing work offline after one download.
 *
 * Nothing here imports the ML runtimes; safe to use from the settings UI.
 */

import { publicAsset } from '@/app/assetUrl';

export type ModelId = 'matte-selfie-multiclass' | 'whisper-base-timestamped';
export type ModelKind = 'matte' | 'asr';

export interface ModelFile {
  /** Path relative to the model base URL. */
  path: string;
  bytes?: number;
}

export interface ModelInfo {
  id: ModelId;
  label: string;
  kind: ModelKind;
  description: string;
  license: string;
  source: string;
  /** Where files are fetched from when no override is supplied. */
  baseUrl: string;
  /** Cache Storage bucket. Whisper uses transformers.js' own bucket. */
  cacheName: string;
  files: ModelFile[];
  /** Display size before downloading; exact bytes come from Content-Length. */
  approxBytes: number;
}

export const MODEL_CACHE = 'ezdit-models-v1';
export const TRANSFORMERS_CACHE = 'transformers-cache';

const MATTE_BASE = publicAsset('models/mediapipe');

export const MODELS: readonly ModelInfo[] = [
  {
    id: 'matte-selfie-multiclass',
    label: 'Webcam matte',
    kind: 'matte',
    description: 'MediaPipe selfie multiclass segmentation for the virtual green screen.',
    license: 'Apache-2.0',
    source: 'https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter',
    baseUrl: MATTE_BASE,
    cacheName: MODEL_CACHE,
    approxBytes: 31_274_000,
    files: [
      { path: 'selfie_multiclass_256x256.tflite', bytes: 16_000_000 },
      { path: 'wasm/vision_wasm_module_internal.js', bytes: 336_995 },
      { path: 'wasm/vision_wasm_module_internal.wasm', bytes: 14_936_553 },
    ],
  },
  {
    id: 'whisper-base-timestamped',
    label: 'Whisper base (word timestamps)',
    kind: 'asr',
    description: 'Multilingual speech recognition with word-level timestamps, WebGPU or WASM.',
    license: 'MIT (model), Apache-2.0 (transformers.js)',
    source: 'https://huggingface.co/onnx-community/whisper-base_timestamped',
    baseUrl: 'https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/main',
    cacheName: TRANSFORMERS_CACHE,
    approxBytes: 169_410_000,
    files: [
      { path: 'config.json', bytes: 2243 },
      { path: 'generation_config.json', bytes: 3832 },
      { path: 'preprocessor_config.json', bytes: 339 },
      { path: 'tokenizer.json', bytes: 2_480_466 },
      { path: 'tokenizer_config.json', bytes: 282_682 },
      { path: 'vocab.json', bytes: 1_036_584 },
      { path: 'merges.txt', bytes: 493_869 },
      { path: 'normalizer.json', bytes: 52_666 },
      { path: 'added_tokens.json', bytes: 34_604 },
      { path: 'special_tokens_map.json', bytes: 2194 },
      { path: 'onnx/encoder_model_fp16.onnx', bytes: 41_270_731 },
      { path: 'onnx/decoder_model_merged_q4.onnx', bytes: 123_738_327 },
    ],
  },
];

export function getModel(id: ModelId): ModelInfo {
  const model = MODELS.find((candidate) => candidate.id === id);
  if (!model) throw new ModelError('unknown', `Unknown model "${id}".`);
  return model;
}

export function baseModelBytes(model: ModelInfo): number {
  return model.files.reduce((total, file) => total + (file.bytes ?? 0), 0);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['kB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export type ModelErrorCode =
  | 'unknown'
  | 'network'
  | 'http'
  | 'not-found'
  | 'storage'
  | 'aborted'
  | 'unsupported';

export class ModelError extends Error {
  readonly code: ModelErrorCode;

  constructor(code: ModelErrorCode, message: string) {
    super(message);
    this.name = 'ModelError';
    this.code = code;
  }
}

/** Map low-level failures to copy a user can act on. */
export function describeModelError(error: unknown): string {
  if (error instanceof ModelError) return error.message;
  if (error instanceof DOMException) {
    if (error.name === 'AbortError') return 'Model download cancelled.';
    if (error.name === 'QuotaExceededError') {
      return 'Not enough browser storage for this model. Free space or clear cached models.';
    }
    return `Browser storage error: ${error.message}`;
  }
  if (error instanceof TypeError) {
    return 'Could not reach the model server. Check your connection and try again.';
  }
  if (error instanceof Error && error.message) return error.message;
  return 'The model could not be loaded. Try clearing cached models and downloading again.';
}

export interface ModelProgress {
  modelId: ModelId;
  /** File currently being downloaded. */
  file: string;
  fileLoaded: number;
  fileTotal: number;
  /** Aggregate bytes across all files. */
  loaded: number;
  total: number;
  /** `0..1`. */
  progress: number;
}

export interface DownloadModelOptions {
  /** Override the registry base, e.g. a self-hosted mirror. */
  baseUrl?: string;
  onProgress?: (progress: ModelProgress) => void;
  signal?: AbortSignal;
}

export interface ModelDownloadResult {
  modelId: ModelId;
  bytes: number;
  files: number;
  /** True when every file was already cached. */
  cached: boolean;
}

function joinUrl(base: string, path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  return `${base.replace(/\/+$/, '')}/${path.replace(/^\/+/, '')}`;
}

/** Cache Storage keys must be absolute URLs; model paths are often app-relative. */
export function absoluteUrl(url: string): string {
  try {
    if (typeof location === 'undefined') return url;
    return new URL(url, location.href).href;
  } catch {
    return url;
  }
}

export function modelFileUrl(model: ModelInfo, file: ModelFile, baseUrl?: string): string {
  return joinUrl(baseUrl ?? model.baseUrl, file.path);
}

function abortError(): DOMException {
  return new DOMException('Model download cancelled.', 'AbortError');
}

async function openCache(name: string): Promise<Cache | null> {
  try {
    if (typeof caches === 'undefined') return null;
    return await caches.open(name);
  } catch {
    return null;
  }
}

interface OpfsStore {
  get(name: string): Promise<Blob | null>;
  put(name: string, blob: Blob): Promise<void>;
}

const OPFS_DIR = 'ezdit-models';

function safeFileName(key: string): string {
  return key.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-160);
}

async function openOpfs(): Promise<OpfsStore | null> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
    const root = await navigator.storage.getDirectory();
    const dir = await root.getDirectoryHandle(OPFS_DIR, { create: true });
    return {
      async get(name) {
        try {
          const handle = await dir.getFileHandle(safeFileName(name));
          return await handle.getFile();
        } catch {
          return null;
        }
      },
      async put(name, blob) {
        const handle = await dir.getFileHandle(safeFileName(name), { create: true });
        const stream = await handle.createWritable();
        await stream.write(blob);
        await stream.close();
      },
    };
  } catch {
    return null;
  }
}

async function cacheRead(cacheName: string, key: string): Promise<Response | null> {
  const cache = await openCache(cacheName);
  if (!cache) return null;
  try {
    return (await cache.match(absoluteUrl(key))) ?? null;
  } catch {
    return null;
  }
}

async function cacheWrite(cacheName: string, key: string, response: Response): Promise<void> {
  const cache = await openCache(cacheName);
  if (cache) {
    try {
      await cache.put(absoluteUrl(key), response.clone());
      return;
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        throw new ModelError(
          'storage',
          'Not enough browser storage for this model. Free space or clear cached models.',
        );
      }
    }
  }

  const opfs = await openOpfs();
  if (!opfs) {
    if (!cache) {
      throw new ModelError(
        'unsupported',
        'This browser has no Cache Storage or OPFS, so models cannot be saved offline.',
      );
    }
    return;
  }
  await opfs.put(key, await response.clone().blob());
}

async function readWithProgress(
  response: Response,
  onChunk: (loaded: number, total: number) => void,
): Promise<ArrayBuffer> {
  if (!response.body) {
    const buffer = await response.arrayBuffer();
    onChunk(buffer.byteLength, buffer.byteLength);
    return buffer;
  }

  const declared = Number(response.headers.get('content-length') ?? 0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onChunk(loaded, declared);
    }
  }

  const output = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output.buffer;
}

export async function isModelCached(
  model: ModelInfo,
  options: { baseUrl?: string } = {},
): Promise<boolean> {
  const cache = await openCache(model.cacheName);
  if (cache) {
    for (const file of model.files) {
      const key = absoluteUrl(modelFileUrl(model, file, options.baseUrl));
      try {
        if (!(await cache.match(key))) return false;
      } catch {
        return false;
      }
    }
    return true;
  }

  const opfs = await openOpfs();
  if (!opfs) return false;
  for (const file of model.files) {
    const key = modelFileUrl(model, file, options.baseUrl);
    if (!(await opfs.get(key))) return false;
  }
  return true;
}

/**
 * transformers.js picks the ONNX variant at runtime (fp16+q4 on WebGPU, q8
 * when it falls back to WASM), so the registry file list only describes the
 * preferred download. Check the tokenizer plus any usable encoder/decoder pair
 * instead of requiring every registry file.
 */
export async function isWhisperModelCached(): Promise<boolean> {
  const model = getModel('whisper-base-timestamped');
  const cache = await openCache(model.cacheName);
  if (!cache) return false;
  const base = model.baseUrl.replace(/\/+$/, '');
  const has = async (path: string): Promise<boolean> => {
    try {
      return Boolean(await cache.match(absoluteUrl(`${base}/${path}`)));
    } catch {
      return false;
    }
  };

  for (const path of [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
  ]) {
    if (!(await has(path))) return false;
  }
  const encoder =
    (await has('onnx/encoder_model_fp16.onnx')) || (await has('onnx/encoder_model_quantized.onnx'));
  if (!encoder) return false;
  for (const path of [
    'onnx/decoder_model_merged_q4.onnx',
    'onnx/decoder_model_merged_q8.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
    'onnx/decoder_model_merged_fp16.onnx',
  ]) {
    if (await has(path)) return true;
  }
  return false;
}

async function downloadFile(
  model: ModelInfo,
  file: ModelFile,
  options: DownloadModelOptions,
  offset: number,
  knownTotal: number,
): Promise<{ bytes: number; total: number }> {
  const url = modelFileUrl(model, file, options.baseUrl);
  const cached = await cacheRead(model.cacheName, url);
  if (cached) {
    const size = Number(cached.headers.get('content-length') ?? 0) || (file.bytes ?? 0);
    options.onProgress?.({
      modelId: model.id,
      file: file.path,
      fileLoaded: size,
      fileTotal: size,
      loaded: offset + size,
      total: Math.max(knownTotal, offset + size),
      progress: 1,
    });
    return { bytes: size, total: Math.max(knownTotal, offset + size) };
  }

  if (options.signal?.aborted) throw abortError();

  let response: Response;
  try {
    response = await fetch(url, { signal: options.signal, cache: 'no-cache' });
  } catch {
    if (options.signal?.aborted) throw abortError();
    throw new ModelError(
      'network',
      `Could not download "${file.path}". Check your connection and try again.`,
    );
  }

  if (response.status === 404) {
    throw new ModelError(
      'not-found',
      `Model file "${file.path}" is missing. Re-run the model setup or use a mirror.`,
    );
  }
  if (!response.ok) {
    throw new ModelError(
      'http',
      `Model server returned ${response.status} for "${file.path}". Try again later or use a mirror.`,
    );
  }

  let fileTotal = Number(response.headers.get('content-length') ?? 0) || (file.bytes ?? 0);
  const total = knownTotal + (fileTotal || 0);
  const onChunk = (loaded: number, declared: number) => {
    if (!fileTotal && declared) {
      fileTotal = declared;
    }
    options.onProgress?.({
      modelId: model.id,
      file: file.path,
      fileLoaded: loaded,
      fileTotal: fileTotal,
      loaded: offset + loaded,
      total: Math.max(total, offset + loaded),
      progress: fileTotal > 0 ? Math.min(1, (offset + loaded) / Math.max(total, 1)) : 0,
    });
  };

  const buffer = await readWithProgress(response, onChunk);
  if (options.signal?.aborted) throw abortError();

  const headers = new Headers();
  headers.set('content-length', String(buffer.byteLength));
  const contentType = response.headers.get('content-type');
  if (contentType) headers.set('content-type', contentType);
  await cacheWrite(
    model.cacheName,
    url,
    new Response(buffer, { status: 200, statusText: 'OK', headers }),
  );

  return { bytes: buffer.byteLength, total: Math.max(knownTotal, offset + buffer.byteLength) };
}

/**
 * Download every file of a model into its offline cache. Already-cached files are
 * skipped, so retrying after a failure resumes at the missing file.
 */
export async function downloadModel(
  modelOrId: ModelInfo | ModelId,
  options: DownloadModelOptions = {},
): Promise<ModelDownloadResult> {
  const model = typeof modelOrId === 'string' ? getModel(modelOrId) : modelOrId;
  if (options.signal?.aborted) throw abortError();

  const knownTotal = model.files.reduce((total, file) => total + (file.bytes ?? 0), 0);
  const cached = await isModelCached(model, { baseUrl: options.baseUrl });
  let offset = 0;
  let files = 0;

  for (const file of model.files) {
    const result = await downloadFile(model, file, options, offset, knownTotal);
    offset += result.bytes;
    files += 1;
  }

  options.onProgress?.({
    modelId: model.id,
    file: '',
    fileLoaded: offset,
    fileTotal: offset,
    loaded: offset,
    total: offset,
    progress: 1,
  });

  return { modelId: model.id, bytes: offset, files, cached };
}

/** Fetch from the offline cache first, then the network (and cache the result). */
export async function fetchModelAsset(
  url: string,
  options: { cacheName?: string; signal?: AbortSignal } = {},
): Promise<ArrayBuffer> {
  const cacheName = options.cacheName ?? MODEL_CACHE;
  const cached = await cacheRead(cacheName, url);
  if (cached) return cached.arrayBuffer();

  const opfs = await openOpfs();
  const stored = await opfs?.get(url);
  if (stored) return stored.arrayBuffer();

  let response: Response;
  try {
    response = await fetch(url, { signal: options.signal });
  } catch {
    throw new ModelError('network', 'Model assets are not cached and the network is unreachable.');
  }
  if (!response.ok) {
    throw new ModelError('http', `Could not fetch model asset (${response.status}): ${url}`);
  }
  if (response.body) {
    await cacheWrite(cacheName, url, response);
  }
  return response.arrayBuffer();
}

export async function clearModelCache(model?: ModelInfo | ModelId): Promise<void> {
  const targets = model ? [typeof model === 'string' ? getModel(model) : model] : [...MODELS];

  for (const target of targets) {
    const cache = await openCache(target.cacheName);
    if (!cache) continue;
    for (const file of target.files) {
      try {
        await cache.delete(absoluteUrl(modelFileUrl(target, file)));
      } catch {
        // Clearing a cache entry is best-effort.
      }
    }
  }
}

/**
 * Serve model assets from Cache Storage when MediaPipe's loader asks for them.
 * The library owns its fetch calls, so this worker-scoped interceptor is the
 * narrowest way to make segmentation work offline after `downloadModel`.
 * Returns a function that restores the original fetch.
 */
export function installModelCacheInterceptor(cacheName = MODEL_CACHE): () => void {
  if (typeof globalThis.fetch !== 'function') return () => {};
  const original = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    let url: string | null = null;
    try {
      if (typeof input === 'string') url = absoluteUrl(input);
      else if (input instanceof URL) url = input.href;
      else url = input.url;
    } catch {
      url = null;
    }
    if (url) {
      const cached = await cacheRead(cacheName, url);
      if (cached) return cached;
    }
    return original(input, init);
  };

  return () => {
    globalThis.fetch = original;
  };
}
