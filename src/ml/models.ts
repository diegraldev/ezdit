/**
 * Model registry, installer and offline cache.
 *
 * Every weight is fetched with byte progress, validated, stored in Cache Storage
 * (OPFS when the Cache API is unavailable) and served locally afterwards. The
 * installer is explicit: a model is `missing`, `partial` or `ready`, and the UI
 * can show the exact bytes, retry a failed file and cancel in flight.
 *
 * Nothing here imports an ML runtime; safe to use from the settings UI and from
 * workers.
 */

import { publicAsset } from '@/app/assetUrl';

export type ModelId = 'matte-selfie-multiclass' | 'whisper-base-timestamped';
export type ModelKind = 'matte' | 'asr';
export type ModelVariantId = 'webgpu' | 'wasm';

export interface ModelFile {
  /** Path relative to the model base URL. Also the cache identity for mirrors. */
  path: string;
  /** Known size in bytes; progress falls back to Content-Length. */
  bytes?: number;
  /**
   * Canonical remote URL for builds that do not ship the file. The bundled
   * mirror (`baseUrl`) is tried first so a self-hosted deployment keeps working
   * offline; this URL is the fallback when that copy is absent.
   */
  remoteUrl?: string;
}

export interface ModelVariant {
  id: ModelVariantId;
  label: string;
  /** Runtime that consumes this variant. */
  device: 'webgpu' | 'wasm';
  files: readonly ModelFile[];
}

export interface ModelInfo {
  id: ModelId;
  label: string;
  kind: ModelKind;
  description: string;
  license: string;
  source: string;
  /** Bundled/self-hosted base. Files missing here fall back to `remoteUrl`. */
  baseUrl: string;
  /** Cache Storage bucket. Whisper uses transformers.js' own bucket. */
  cacheName: string;
  /** Files every variant needs. */
  files: readonly ModelFile[];
  /** Runtime-specific weights. Matte has none (one tflite for both delegates). */
  variants: readonly ModelVariant[];
  defaultVariant?: ModelVariantId;
  /** Display size for the default variant before downloading. */
  approxBytes: number;
}

/** Cache buckets created by this module. `v1` only ever held corrupt entries. */
export const MODEL_CACHE = 'ezdit-models-v2';
export const MATTE_CACHE = MODEL_CACHE;
export const TRANSFORMERS_CACHE = 'transformers-cache';
/** Old bucket, cleared on demand and ignored by every read. */
export const LEGACY_MODEL_CACHES = ['ezdit-models-v1'] as const;

const MATTE_BASE = publicAsset('models/mediapipe');
const MATTE_REMOTE =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite';
const WHISPER_BASE = 'https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/main';
const WHISPER_METADATA: readonly ModelFile[] = [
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
];
const WHISPER_VARIANTS: readonly ModelVariant[] = [
  {
    id: 'webgpu',
    label: 'WebGPU (fp16 + q4)',
    device: 'webgpu',
    files: [
      { path: 'onnx/encoder_model_fp16.onnx', bytes: 41_270_731 },
      { path: 'onnx/decoder_model_merged_q4.onnx', bytes: 123_738_327 },
    ],
  },
  {
    id: 'wasm',
    label: 'WASM (q8)',
    device: 'wasm',
    files: [
      { path: 'onnx/encoder_model_quantized.onnx', bytes: 23_159_167 },
      { path: 'onnx/decoder_model_merged_quantized.onnx', bytes: 53_712_708 },
    ],
  },
];

export const MODELS: readonly ModelInfo[] = [
  {
    id: 'matte-selfie-multiclass',
    label: 'Webcam matte',
    kind: 'matte',
    description: 'MediaPipe selfie multiclass segmentation for the virtual green screen.',
    license: 'Apache-2.0',
    source: 'https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter',
    baseUrl: MATTE_BASE,
    cacheName: MATTE_CACHE,
    approxBytes: 16_371_837,
    files: [
      {
        path: 'selfie_multiclass_256x256.tflite',
        bytes: 16_371_837,
        remoteUrl: MATTE_REMOTE,
      },
    ],
    variants: [],
  },
  {
    id: 'whisper-base-timestamped',
    label: 'Whisper base (word timestamps)',
    kind: 'asr',
    description: 'Multilingual speech recognition with word-level timestamps, WebGPU or WASM.',
    license: 'MIT (model), Apache-2.0 (transformers.js)',
    source: 'https://huggingface.co/onnx-community/whisper-base_timestamped',
    baseUrl: WHISPER_BASE,
    cacheName: TRANSFORMERS_CACHE,
    approxBytes: 169_398_537,
    files: WHISPER_METADATA,
    variants: WHISPER_VARIANTS,
    defaultVariant: 'webgpu',
  },
];

export function getModel(id: ModelId): ModelInfo {
  const model = MODELS.find((candidate) => candidate.id === id);
  if (!model) throw new ModelError('unknown', `Unknown model "${id}".`);
  return model;
}

export function getVariant(model: ModelInfo, id?: ModelVariantId): ModelVariant | undefined {
  if (model.variants.length === 0) return undefined;
  const wanted = id ?? model.defaultVariant ?? model.variants[0]?.id;
  return model.variants.find((variant) => variant.id === wanted) ?? model.variants[0];
}

/** Every file needed for a variant, shared metadata first. */
export function modelFiles(model: ModelInfo, variantId?: ModelVariantId): readonly ModelFile[] {
  const variant = getVariant(model, variantId);
  return variant ? [...model.files, ...variant.files] : model.files;
}

/** Union of several variants' files (e.g. WebGPU plus its WASM fallback). */
export function modelFilesFor(
  model: ModelInfo,
  variantIds: readonly ModelVariantId[],
): readonly ModelFile[] {
  const files = [...model.files];
  const seen = new Set(files.map((file) => file.path));
  for (const variant of model.variants) {
    if (!variantIds.includes(variant.id)) continue;
    for (const file of variant.files) {
      if (seen.has(file.path)) continue;
      seen.add(file.path);
      files.push(file);
    }
  }
  return files;
}

export function modelBytes(model: ModelInfo, variantId?: ModelVariantId): number {
  return modelFiles(model, variantId).reduce((total, file) => total + (file.bytes ?? 0), 0);
}

/** Size of the default variant; kept for the caption dialog's "about" copy. */
export function baseModelBytes(model: ModelInfo): number {
  return modelBytes(model, model.defaultVariant);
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
  | 'corrupt'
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
  variant?: ModelVariantId;
  /** File currently being downloaded; empty between files. */
  file: string;
  fileLoaded: number;
  fileTotal: number;
  /** Aggregate bytes across every file in the plan. */
  loaded: number;
  total: number;
  /** `0..1`. */
  progress: number;
  /** True while the current file comes from the offline cache. */
  cached: boolean;
}

export interface DownloadModelOptions {
  /** Override the bundled mirror base, e.g. a self-hosted model host. */
  baseUrl?: string;
  /** Weights variant; defaults to the model default (WebGPU for Whisper). */
  variant?: ModelVariantId;
  /** Download every Whisper variant so a GPU fallback still works offline. */
  allVariants?: boolean;
  onProgress?: (progress: ModelProgress) => void;
  signal?: AbortSignal;
  /** Network attempts per file. Already-cached files are never downloaded twice. */
  retries?: number;
}

export interface ModelDownloadResult {
  modelId: ModelId;
  variant?: ModelVariantId;
  bytes: number;
  files: number;
  /** True when every file was already cached before this call. */
  cached: boolean;
}

export async function detectMlDevice(): Promise<ModelVariantId> {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return 'wasm';
    const adapter = await navigator.gpu.requestAdapter();
    return adapter ? 'webgpu' : 'wasm';
  } catch {
    return 'wasm';
  }
}

/** Resolve the Whisper weights the current browser will actually load. */
export async function whisperVariantId(): Promise<ModelVariantId> {
  return (await detectMlDevice()) === 'webgpu' ? 'webgpu' : 'wasm';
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

/**
 * Where a file can come from, in priority order. An explicit `baseUrl` pins one
 * source; otherwise the bundled mirror wins and the canonical remote URL is the
 * fallback. The fallback matters because `public/models/` is git-ignored, so a
 * deployed build normally has no bundled copy.
 */
export function modelFileCandidates(model: ModelInfo, file: ModelFile, baseUrl?: string): string[] {
  const bundled = joinUrl(baseUrl ?? model.baseUrl, file.path);
  if (baseUrl || !file.remoteUrl) return [bundled];
  return bundled === file.remoteUrl ? [bundled] : [bundled, file.remoteUrl];
}

/** Primary URL for a file; kept for callers that only need one. */
export function modelFileUrl(model: ModelInfo, file: ModelFile, baseUrl?: string): string {
  return modelFileCandidates(model, file, baseUrl)[0] ?? joinUrl(model.baseUrl, file.path);
}

export type ModelFileFormat = 'json' | 'tflite' | 'onnx' | 'wasm' | 'js' | 'binary';

export function modelFileFormat(path: string): ModelFileFormat {
  const clean = path.split('?')[0]?.toLowerCase() ?? '';
  if (clean.endsWith('.json')) return 'json';
  if (clean.endsWith('.tflite')) return 'tflite';
  if (clean.endsWith('.onnx')) return 'onnx';
  if (clean.endsWith('.wasm')) return 'wasm';
  if (clean.endsWith('.js') || clean.endsWith('.mjs')) return 'js';
  return 'binary';
}

const HTML_PREFIXES = ['<!doctype', '<html', '<head', '<body'] as const;

/**
 * The editor is a single-page app: a missing model path falls through to
 * `index.html` with status 200 (Vite dev and Vercel rewrites both do this). It is
 * the single most confusing failure mode, so detect it before caching anything.
 */
export function looksLikeHtml(bytes: Uint8Array): boolean {
  const head = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart().toLowerCase();
  if (head.startsWith('\uFEFF')) return looksLikeHtml(bytes.subarray(3));
  return HTML_PREFIXES.some((prefix) => head.startsWith(prefix));
}

function firstNonSpace(bytes: Uint8Array): number {
  for (let index = 0; index < Math.min(bytes.length, 64); index += 1) {
    const byte = bytes[index];
    if (byte === undefined) break;
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d) continue;
    return byte;
  }
  return -1;
}

function ascii(bytes: Uint8Array, start: number, end: number): string {
  return String.fromCharCode(...bytes.subarray(start, end));
}

/**
 * Reject empty bodies, HTML error pages and files whose magic bytes do not match
 * their extension. Returns a user-readable reason or `null` when the file looks
 * valid.
 */
export function validateModelBytes(path: string, bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0) return 'the file is empty';
  if (looksLikeHtml(bytes)) {
    return 'the server returned the app page instead of the file (missing asset or login proxy)';
  }
  switch (modelFileFormat(path)) {
    case 'json': {
      const first = firstNonSpace(bytes);
      if (first !== 0x7b && first !== 0x5b) return 'the JSON file is malformed';
      return null;
    }
    case 'tflite':
      return ascii(bytes, 4, 8) === 'TFL3' ? null : 'the TFLite header is missing';
    case 'onnx': {
      // ONNX is a protobuf document; field 1 (ir_version) starts with tag 0x08.
      if (firstNonSpace(bytes) !== 0x08) return 'the ONNX header is missing';
      return null;
    }
    case 'wasm':
      return bytes[0] === 0x00 && ascii(bytes, 1, 4) === 'asm'
        ? null
        : 'the WASM header is missing';
    default:
      return null;
  }
}

function abortError(): DOMException {
  return new DOMException('Model download cancelled.', 'AbortError');
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError();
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
  remove(name: string): Promise<void>;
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
      async remove(name) {
        try {
          await dir.removeEntry(safeFileName(name));
        } catch {
          // Already gone.
        }
      },
    };
  } catch {
    return null;
  }
}

async function cacheRead(cacheName: string, url: string): Promise<Response | null> {
  const cache = await openCache(cacheName);
  if (!cache) return null;
  try {
    return (await cache.match(absoluteUrl(url))) ?? null;
  } catch {
    return null;
  }
}

async function cacheDelete(cacheName: string, url: string): Promise<void> {
  const cache = await openCache(cacheName);
  if (!cache) return;
  try {
    await cache.delete(absoluteUrl(url));
  } catch {
    // Best effort.
  }
}

async function cacheWrite(cacheName: string, url: string, body: Uint8Array, headers: Headers) {
  const copy = new Uint8Array(body);
  const cache = await openCache(cacheName);
  if (cache) {
    try {
      await cache.put(
        absoluteUrl(url),
        new Response(copy, { status: 200, statusText: 'OK', headers }),
      );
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
  await opfs.put(url, new Blob([copy]));
}

async function readCachedBlob(cacheName: string, url: string): Promise<Blob | null> {
  const response = await cacheRead(cacheName, url);
  if (response) {
    try {
      return await response.blob();
    } catch {
      return null;
    }
  }
  const opfs = await openOpfs();
  return (await opfs?.get(url)) ?? null;
}

interface CachedHead {
  head: Uint8Array;
  size: number;
}

/**
 * Read only the first bytes of a cached file. Status checks run on every dialog
 * open, and reading 246 MB of ONNX just to inspect a magic number would stall
 * the UI.
 */
async function readCachedHead(cacheName: string, url: string): Promise<CachedHead | null> {
  const blob = await readCachedBlob(cacheName, url);
  if (!blob) return null;
  try {
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    return { head, size: blob.size };
  } catch {
    return null;
  }
}

function cachedHeadIsValid(path: string, cached: CachedHead): boolean {
  return cached.size > 0 && validateModelBytes(path, cached.head) === null;
}

async function readWithProgress(
  response: Response,
  onChunk: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  if (!response.body) {
    const buffer = new Uint8Array(await response.arrayBuffer());
    onChunk(buffer.byteLength, buffer.byteLength);
    return buffer;
  }

  const declared = Number(response.headers.get('content-length') ?? 0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;

  try {
    while (true) {
      throwIfAborted(signal);
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        onChunk(loaded, declared);
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }

  const output = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function corruptError(file: ModelFile, reason: string, url: string): ModelError {
  const where = /^https?:/i.test(url) ? new URL(url).host : 'the app server';
  return new ModelError(
    'corrupt',
    `The downloaded "${file.path}" is not a valid model file: ${reason}. It came from ${where}. Clear cached models and try again, or install the model under public/models.`,
  );
}

interface FileBytes {
  bytes: Uint8Array<ArrayBuffer>;
  cached: boolean;
  url: string;
}

/**
 * Cache-first read of one model file, validating before and after the network.
 * Corrupt cached entries (the old HTML-page bug) are deleted and re-fetched.
 */
async function acquireFile(
  model: ModelInfo,
  file: ModelFile,
  options: DownloadModelOptions,
  onFileProgress?: (loaded: number, total: number, cached: boolean) => void,
): Promise<FileBytes> {
  const urls = modelFileCandidates(model, file, options.baseUrl);

  for (const url of urls) {
    const cached = await readCachedBlob(model.cacheName, url);
    if (!cached) continue;
    const bytes = new Uint8Array(await cached.arrayBuffer());
    if (validateModelBytes(file.path, bytes)) {
      await cacheDelete(model.cacheName, url);
      continue;
    }
    onFileProgress?.(bytes.byteLength, bytes.byteLength, true);
    return { bytes, cached: true, url };
  }

  throwIfAborted(options.signal);
  const attempts = Math.max(1, (options.retries ?? 1) + 1);
  let lastError: unknown = null;

  for (const url of urls) {
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      throwIfAborted(options.signal);
      if (attempt > 0) await delay(300 * attempt, options.signal);
      let response: Response;
      try {
        response = await fetch(url, { signal: options.signal, cache: 'no-cache' });
      } catch {
        if (options.signal?.aborted) throw abortError();
        lastError = new ModelError(
          'network',
          `Could not download "${file.path}". Check your connection and try again.`,
        );
        continue;
      }

      if (response.status === 404) {
        lastError = new ModelError(
          'not-found',
          `Model file "${file.path}" is missing. Run the model setup or point the download at a mirror.`,
        );
        // A 404 means this source will never work; try the next candidate.
        break;
      }
      if (!response.ok) {
        lastError = new ModelError(
          'http',
          `The model server returned ${response.status} for "${file.path}". Try again later or use a mirror.`,
        );
        continue;
      }

      const declared = Number(response.headers.get('content-length') ?? 0) || (file.bytes ?? 0);
      let bytes: Uint8Array<ArrayBuffer>;
      try {
        bytes = await readWithProgress(
          response,
          (loaded) => onFileProgress?.(loaded, declared, false),
          options.signal,
        );
      } catch (error) {
        if (options.signal?.aborted) throw abortError();
        lastError = new ModelError(
          'network',
          `The download of "${file.path}" stopped early. Check your connection and try again.`,
        );
        void error;
        continue;
      }

      const reason = validateModelBytes(file.path, bytes);
      if (reason) {
        lastError = corruptError(file, reason, url);
        continue;
      }

      const headers = new Headers();
      headers.set('content-length', String(bytes.byteLength));
      const contentType = response.headers.get('content-type');
      if (contentType && !contentType.includes('text/html'))
        headers.set('content-type', contentType);
      await cacheWrite(model.cacheName, url, bytes, headers);
      onFileProgress?.(bytes.byteLength, bytes.byteLength, false);
      return { bytes, cached: false, url };
    }
    if (lastError instanceof ModelError && lastError.code === 'network') break;
  }

  if (lastError instanceof ModelError) throw lastError;
  throw new ModelError(
    'not-found',
    `Model file "${file.path}" could not be loaded from the app or the model host.`,
  );
}

export interface ModelStatusFile {
  path: string;
  bytes: number;
  cached: boolean;
}

export type ModelStatusState = 'ready' | 'partial' | 'missing' | 'unsupported';

export interface ModelStatus {
  modelId: ModelId;
  variant?: ModelVariantId;
  state: ModelStatusState;
  files: ModelStatusFile[];
  filesCached: number;
  filesTotal: number;
  cachedBytes: number;
  totalBytes: number;
  /** `0..1`, weighted by bytes when sizes are known. */
  progress: number;
}

export interface ModelStatusOptions {
  baseUrl?: string;
  variant?: ModelVariantId;
  /**
   * Every variant that must be present for the install to count as complete.
   * Use this to include the WASM fallback so a WebGPU failure still works
   * offline.
   */
  variants?: readonly ModelVariantId[];
  signal?: AbortSignal;
}

/** True when a durable offline store exists (Cache Storage or OPFS). */
export function hasModelStorage(): boolean {
  try {
    if (typeof caches !== 'undefined') return true;
    return typeof navigator !== 'undefined' && Boolean(navigator.storage?.getDirectory);
  } catch {
    return false;
  }
}

/** Inspect the cache without downloading anything. */
export async function getModelStatus(
  modelOrId: ModelInfo | ModelId,
  options: ModelStatusOptions = {},
): Promise<ModelStatus> {
  const model = typeof modelOrId === 'string' ? getModel(modelOrId) : modelOrId;
  const variant = getVariant(model, options.variant);
  const files =
    options.variants && options.variants.length > 0
      ? modelFilesFor(model, options.variants)
      : modelFiles(model, variant?.id);
  const status: ModelStatusFile[] = [];
  const supported = hasModelStorage();
  let cachedBytes = 0;
  let totalBytes = 0;

  for (const file of files) {
    throwIfAborted(options.signal);
    // Prefer the registry size so the UI can say "42 MB of 161 MB" even when a
    // byte-for-byte mirror differs slightly; fall back to what is cached.
    let bytes = file.bytes ?? 0;
    let cached = false;
    for (const url of supported ? modelFileCandidates(model, file, options.baseUrl) : []) {
      const entry = await readCachedHead(model.cacheName, url);
      if (!entry) continue;
      if (!cachedHeadIsValid(file.path, entry)) {
        await cacheDelete(model.cacheName, url);
        continue;
      }
      if (!bytes) bytes = entry.size;
      cached = true;
      break;
    }
    totalBytes += bytes;
    if (cached) cachedBytes += bytes;
    status.push({ path: file.path, bytes, cached });
  }

  const filesCached = status.filter((file) => file.cached).length;
  const state: ModelStatusState = !supported
    ? 'unsupported'
    : filesCached === status.length
      ? 'ready'
      : filesCached === 0
        ? 'missing'
        : 'partial';

  return {
    modelId: model.id,
    ...(variant ? { variant: variant.id } : {}),
    state,
    files: status,
    filesCached,
    filesTotal: status.length,
    cachedBytes,
    totalBytes,
    progress: totalBytes > 0 ? Math.min(1, cachedBytes / totalBytes) : 0,
  };
}

export async function isModelCached(
  model: ModelInfo,
  options: { baseUrl?: string; variant?: ModelVariantId } = {},
): Promise<boolean> {
  const status = await getModelStatus(model, options);
  return status.state === 'ready';
}

/**
 * Compatibility helper. Whisper needs one complete weights variant *plus* the
 * tokenizer metadata; the WASM pair is checked too so an install that only
 * fetched the WebGPU weights is reported as partial, not ready.
 */
export async function isWhisperModelCached(variant?: ModelVariantId): Promise<boolean> {
  const model = getModel('whisper-base-timestamped');
  const resolved = variant ?? (await whisperVariantId());
  const status = await getModelStatus(model, { variant: resolved });
  return status.state === 'ready';
}

interface InstallPlan {
  variant?: ModelVariant;
  files: ModelFile[];
  groups: Array<{ variant?: ModelVariant; files: ModelFile[] }>;
}

function installPlan(model: ModelInfo, options: DownloadModelOptions): InstallPlan {
  const variant = getVariant(model, options.variant ?? model.defaultVariant);
  const groups: InstallPlan['groups'] = [];
  if (options.allVariants && model.variants.length > 0) {
    for (const candidate of model.variants) {
      groups.push({ variant: candidate, files: [...candidate.files] });
    }
  } else if (variant) {
    groups.push({ variant, files: [...variant.files] });
  }

  const files = [...model.files, ...groups.flatMap((group) => group.files)];
  return { variant, files, groups };
}

/**
 * Download every file needed for one variant into the offline cache. Already
 * cached files are skipped, so retrying after a failure resumes at the missing
 * file. The aggregate progress is weighted by known byte sizes.
 */
export async function downloadModel(
  modelOrId: ModelInfo | ModelId,
  options: DownloadModelOptions = {},
): Promise<ModelDownloadResult> {
  const model = typeof modelOrId === 'string' ? getModel(modelOrId) : modelOrId;
  throwIfAborted(options.signal);

  const plan = installPlan(model, options);
  let total = plan.files.reduce((sum, file) => sum + (file.bytes ?? 0), 0);
  let done = 0;
  let files = 0;
  let downloaded = 0;
  let fullyCached = true;

  const emit = (file: string, fileLoaded: number, fileTotal: number, cached: boolean) => {
    const loaded = done + fileLoaded;
    options.onProgress?.({
      modelId: model.id,
      ...(plan.variant ? { variant: plan.variant.id } : {}),
      file,
      fileLoaded,
      fileTotal,
      loaded,
      total: Math.max(total, loaded),
      progress: total > 0 ? Math.min(1, loaded / total) : 0,
      cached,
    });
  };

  for (const file of plan.files) {
    const result = await acquireFile(model, file, options, (loaded, fileTotal, cached) => {
      if (!cached) fullyCached = false;
      emit(file.path, loaded, fileTotal, cached);
    });
    // Registry sizes are exact, but keep progress honest if a mirror serves a
    // different revision: re-base the total on what actually arrived.
    total += result.bytes.byteLength - (file.bytes ?? result.bytes.byteLength);
    total = Math.max(total, done + result.bytes.byteLength);
    done += result.bytes.byteLength;
    files += 1;
    if (!result.cached) downloaded += result.bytes.byteLength;
  }

  options.onProgress?.({
    modelId: model.id,
    ...(plan.variant ? { variant: plan.variant.id } : {}),
    file: '',
    fileLoaded: done,
    fileTotal: done,
    loaded: done,
    total: Math.max(total, done),
    progress: 1,
    cached: fullyCached,
  });
  return {
    modelId: model.id,
    ...(plan.variant ? { variant: plan.variant.id } : {}),
    bytes: downloaded,
    files,
    cached: fullyCached,
  };
}

export interface FetchModelAssetOptions {
  cacheName?: string;
  signal?: AbortSignal;
  onProgress?: (loaded: number, total: number) => void;
}

/** Cache-first read of one model URL, validated the same way as an install. */
export async function fetchModelAsset(
  url: string,
  options: FetchModelAssetOptions = {},
): Promise<ArrayBuffer> {
  const cacheName = options.cacheName ?? MODEL_CACHE;
  const cached = await readCachedBlob(cacheName, url);
  if (cached) {
    const bytes = new Uint8Array(await cached.arrayBuffer());
    if (!validateModelBytes(url, bytes)) return bytes.buffer;
    await cacheDelete(cacheName, url);
  }

  let response: Response;
  try {
    response = await fetch(url, { signal: options.signal });
  } catch {
    throw new ModelError(
      'network',
      'The model is not cached yet and the model server is unreachable. Connect once to install it.',
    );
  }
  if (!response.ok) {
    throw new ModelError('http', `Could not fetch the model asset (${response.status}).`);
  }
  const bytes: Uint8Array<ArrayBuffer> = options.onProgress
    ? await readWithProgress(response, options.onProgress, options.signal)
    : new Uint8Array(await response.arrayBuffer());
  const reason = validateModelBytes(url, bytes);
  if (reason) throw corruptError({ path: url }, reason, url);

  const headers = new Headers({ 'content-length': String(bytes.byteLength) });
  const contentType = response.headers.get('content-type');
  if (contentType && !contentType.includes('text/html')) headers.set('content-type', contentType);
  else if (modelFileFormat(url) === 'wasm') headers.set('content-type', 'application/wasm');
  await cacheWrite(cacheName, url, bytes, headers);
  return bytes.buffer;
}

/** Read one registered file for a runtime (matte worker), cache-first. */
export async function readModelFile(
  modelId: ModelId,
  path: string,
  options: DownloadModelOptions = {},
): Promise<ArrayBuffer> {
  const model = getModel(modelId);
  const file = modelFiles(model, options.variant).find((candidate) => candidate.path === path);
  if (!file) throw new ModelError('unknown', `"${path}" is not part of ${model.label}.`);
  const result = await acquireFile(model, file, options);
  return result.bytes.buffer;
}

/** Remove every cached file for one model (or all models). */
export async function clearModelCache(model?: ModelInfo | ModelId): Promise<void> {
  const targets = model ? [typeof model === 'string' ? getModel(model) : model] : [...MODELS];

  for (const target of targets) {
    for (const cacheName of [target.cacheName, ...LEGACY_MODEL_CACHES]) {
      const cache = await openCache(cacheName);
      if (!cache) continue;
      for (const file of modelFiles(target)) {
        for (const url of modelFileCandidates(target, file)) {
          try {
            await cache.delete(absoluteUrl(url));
          } catch {
            // Clearing a cache entry is best-effort.
          }
        }
      }
    }
    const opfs = await openOpfs();
    if (!opfs) continue;
    for (const file of modelFiles(target)) {
      for (const url of modelFileCandidates(target, file)) await opfs.remove(url);
    }
  }
}
