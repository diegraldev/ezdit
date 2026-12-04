import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  absoluteUrl,
  baseModelBytes,
  clearModelCache,
  describeModelError,
  downloadModel,
  formatBytes,
  getModel,
  getModelStatus,
  getVariant,
  isModelCached,
  isWhisperModelCached,
  looksLikeHtml,
  MODELS,
  ModelError,
  modelBytes,
  modelFileCandidates,
  modelFiles,
  modelFileUrl,
  validateModelBytes,
  whisperVariantId,
} from './models';

const WHISPER_BASE = 'https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/main';
const MATTE_REMOTE =
  'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/1/selfie_multiclass_256x256.tflite';

function encoded(text: string): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(text);
}

function tfliteBytes(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16);
  bytes.set(encoded('TFL3'), 4);
  return bytes;
}

function onnxBytes(): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16);
  bytes[0] = 0x08;
  bytes[1] = 0x09;
  return bytes;
}

function validBytes(path: string): Uint8Array<ArrayBuffer> {
  if (path.endsWith('.json')) return encoded('{"model_type":"whisper"}');
  if (path.endsWith('.tflite')) return tfliteBytes();
  if (path.endsWith('.onnx')) return onnxBytes();
  if (path.endsWith('.wasm')) return new Uint8Array([0x00, 0x61, 0x73, 0x6d, 0x01]);
  return encoded('bytes');
}

class MemoryCache {
  readonly entries = new Map<string, Response>();

  async match(url: string): Promise<Response | undefined> {
    const found = this.entries.get(url);
    return found ? found.clone() : undefined;
  }

  async put(url: string, response: Response): Promise<void> {
    this.entries.set(url, response.clone());
  }

  async delete(url: string): Promise<boolean> {
    return this.entries.delete(url);
  }
}

function installCaches(): Map<string, MemoryCache> {
  const caches = new Map<string, MemoryCache>();
  vi.stubGlobal('caches', {
    open: async (name: string) => {
      let cache = caches.get(name);
      if (!cache) {
        cache = new MemoryCache();
        caches.set(name, cache);
      }
      return cache;
    },
  });
  return caches;
}

function seed(cache: MemoryCache, url: string, path: string): void {
  cache.entries.set(
    url,
    new Response(validBytes(path), {
      status: 200,
      headers: { 'content-length': String(validBytes(path).byteLength) },
    }),
  );
}

function seedWhisper(cache: MemoryCache, variant: 'webgpu' | 'wasm'): void {
  const model = getModel('whisper-base-timestamped');
  for (const file of modelFiles(model, variant)) {
    seed(cache, `${WHISPER_BASE}/${file.path}`, file.path);
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('formatBytes', () => {
  it('formats small and large values', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.00 kB');
    expect(formatBytes(1536)).toBe('1.50 kB');
    expect(formatBytes(169_398_537)).toBe('162 MB');
    expect(formatBytes(1_500_000_000)).toBe('1.40 GB');
  });

  it('handles invalid values', () => {
    expect(formatBytes(Number.NaN)).toBe('0 B');
    expect(formatBytes(-10)).toBe('0 B');
  });
});

describe('model registry', () => {
  it('has unique ids and useful metadata', () => {
    const ids = MODELS.map((model) => model.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const model of MODELS) {
      expect(model.label.length).toBeGreaterThan(0);
      expect(model.license.length).toBeGreaterThan(0);
      expect(model.files.length).toBeGreaterThan(0);
      expect(model.approxBytes).toBeGreaterThan(0);
      expect(baseModelBytes(model)).toBeGreaterThan(0);
    }
  });

  it('wraps artefacts in a shell that is missing from a deployed build', () => {
    const matte = getModel('matte-selfie-multiclass');
    expect(matte.files).toHaveLength(1);
    expect(matte.files[0]?.remoteUrl).toBe(MATTE_REMOTE);
    expect(modelBytes(matte)).toBe(16_371_837);
    expect(matte.variants).toHaveLength(0);
  });

  it('separates WebGPU and WASM Whisper weights', () => {
    const whisper = getModel('whisper-base-timestamped');
    const webgpu = getVariant(whisper, 'webgpu');
    const wasm = getVariant(whisper, 'wasm');
    expect(webgpu?.files.map((file) => file.path)).toEqual([
      'onnx/encoder_model_fp16.onnx',
      'onnx/decoder_model_merged_q4.onnx',
    ]);
    expect(wasm?.files.map((file) => file.path)).toEqual([
      'onnx/encoder_model_quantized.onnx',
      'onnx/decoder_model_merged_quantized.onnx',
    ]);
    // Metadata is shared; only the weights differ.
    expect(modelBytes(whisper, 'webgpu')).toBe(169_398_537);
    expect(modelBytes(whisper, 'wasm')).toBe(81_261_354);
    expect(modelFiles(whisper, 'wasm').length).toBe(12);
  });

  it('finds known models and rejects unknown ones', () => {
    expect(getModel('matte-selfie-multiclass').kind).toBe('matte');
    expect(getModel('whisper-base-timestamped').kind).toBe('asr');
    expect(() => getModel('nope' as never)).toThrow(ModelError);
  });
});

describe('model URL resolution', () => {
  it('prefers the bundled mirror and keeps the canonical remote as fallback', () => {
    const matte = getModel('matte-selfie-multiclass');
    const file = matte.files[0];
    expect(file).toBeDefined();
    if (!file) return;
    expect(modelFileCandidates(matte, file)).toEqual([
      '/models/mediapipe/selfie_multiclass_256x256.tflite',
      MATTE_REMOTE,
    ]);
    expect(modelFileUrl(matte, file)).toBe('/models/mediapipe/selfie_multiclass_256x256.tflite');
  });

  it('honours an explicit self-hosted base', () => {
    const matte = getModel('matte-selfie-multiclass');
    const file = matte.files[0];
    if (!file) return;
    expect(modelFileCandidates(matte, file, 'https://mirror.example/models/')).toEqual([
      `https://mirror.example/models/${file.path}`,
    ]);
    expect(modelFileUrl(matte, file, 'https://mirror.example/models/')).toBe(
      `https://mirror.example/models/${file.path}`,
    );
  });

  it('keeps the Hugging Face path transformers.js expects', () => {
    const whisper = getModel('whisper-base-timestamped');
    const config = whisper.files[0];
    if (!config) return;
    expect(modelFileUrl(whisper, config)).toBe(`${WHISPER_BASE}/config.json`);
  });

  it('resolves app paths against the deployed base', () => {
    expect(absoluteUrl('/models/x.bin')).toBe('/models/x.bin');
    expect(absoluteUrl('https://cdn.example/x.bin')).toBe('https://cdn.example/x.bin');
  });
});

describe('model file validation', () => {
  it('rejects the SPA fallback HTML that a missing asset returns', () => {
    const html = encoded('<!doctype html><html lang="en">');
    expect(looksLikeHtml(html)).toBe(true);
    expect(validateModelBytes('config.json', html)).toContain('app page');
    expect(validateModelBytes('x.tflite', html)).toContain('app page');
    expect(validateModelBytes('x.onnx', html)).toContain('app page');
  });

  it('checks the magic bytes of each format', () => {
    expect(validateModelBytes('x.tflite', tfliteBytes())).toBeNull();
    expect(validateModelBytes('x.tflite', encoded('not a model'))).toContain('TFLite');
    expect(validateModelBytes('x.onnx', onnxBytes())).toBeNull();
    expect(validateModelBytes('x.onnx', encoded('not a model'))).toContain('ONNX');
    expect(validateModelBytes('x.json', encoded('{"a":1}'))).toBeNull();
    expect(validateModelBytes('x.json', encoded('null'))).toContain('JSON');
    expect(validateModelBytes('x.wasm', new Uint8Array([0x00, 0x61, 0x73, 0x6d]))).toBeNull();
    expect(validateModelBytes('x.wasm', tfliteBytes())).toContain('WASM');
    expect(validateModelBytes('x.bin', new Uint8Array(0))).toContain('empty');
  });
});

describe('cache status', () => {
  it('reports missing, partial and ready without downloading', async () => {
    const caches = installCaches();
    const model = getModel('whisper-base-timestamped');
    const cache = new MemoryCache();
    caches.set('transformers-cache', cache);

    const missing = await getModelStatus(model, { variant: 'wasm' });
    expect(missing.state).toBe('missing');
    expect(missing.progress).toBe(0);

    seed(cache, `${WHISPER_BASE}/config.json`, 'config.json');
    const partial = await getModelStatus(model, { variant: 'wasm' });
    expect(partial.state).toBe('partial');
    expect(partial.filesCached).toBe(1);
    expect(partial.totalBytes).toBe(81_261_354);

    seedWhisper(cache, 'wasm');
    const ready = await getModelStatus(model, { variant: 'wasm' });
    expect(ready.state).toBe('ready');
    expect(ready.progress).toBe(1);
    expect(await isWhisperModelCached('wasm')).toBe(true);
    expect(await isWhisperModelCached('webgpu')).toBe(false);
    expect(await isModelCached(model, { variant: 'wasm' })).toBe(true);
  });

  it('accepts the remote fallback for a bundled model', async () => {
    const caches = installCaches();
    const matte = getModel('matte-selfie-multiclass');
    const cache = new MemoryCache();
    caches.set('ezdit-models-v2', cache);
    seed(cache, MATTE_REMOTE, 'selfie_multiclass_256x256.tflite');

    const status = await getModelStatus(matte);
    expect(status.state).toBe('ready');
    expect(status.cachedBytes).toBe(16_371_837);
  });

  it('drops a corrupt cached file instead of trusting it', async () => {
    const caches = installCaches();
    const matte = getModel('matte-selfie-multiclass');
    const cache = new MemoryCache();
    caches.set('ezdit-models-v2', cache);
    cache.entries.set(
      '/models/mediapipe/selfie_multiclass_256x256.tflite',
      new Response(encoded('<!doctype html>'), { status: 200 }),
    );

    const status = await getModelStatus(matte);
    expect(status.state).toBe('missing');
    expect(cache.entries.size).toBe(0);
  });

  it('reports unsupported storage instead of a false ready', async () => {
    const status = await getModelStatus(getModel('matte-selfie-multiclass'));
    expect(status.state).toBe('unsupported');
    expect(status.cachedBytes).toBe(0);
    expect(await isWhisperModelCached('wasm')).toBe(false);
  });

  it('counts the WASM fallback as part of a WebGPU install', async () => {
    const caches = installCaches();
    const model = getModel('whisper-base-timestamped');
    const cache = new MemoryCache();
    caches.set('transformers-cache', cache);
    seedWhisper(cache, 'webgpu');
    const webgpuOnly = await getModelStatus(model, { variant: 'webgpu', variants: ['webgpu'] });
    expect(webgpuOnly.state).toBe('ready');
    expect(webgpuOnly.totalBytes).toBe(169_398_537);

    const withFallback = await getModelStatus(model, {
      variant: 'webgpu',
      variants: ['webgpu', 'wasm'],
    });
    expect(withFallback.state).toBe('partial');
    expect(withFallback.filesTotal).toBe(14);
    expect(withFallback.totalBytes).toBe(246_270_412);

    seedWhisper(cache, 'wasm');
    const complete = await getModelStatus(model, {
      variant: 'webgpu',
      variants: ['webgpu', 'wasm'],
    });
    expect(complete.state).toBe('ready');
    expect(complete.progress).toBe(1);
  });
});

describe('downloadModel', () => {
  it('downloads, validates, caches and reports monotonic progress', async () => {
    const caches = installCaches();
    const model = getModel('whisper-base-timestamped');
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      calls.push(input);
      const path = input.replace(`${WHISPER_BASE}/`, '');
      return new Response(validBytes(path), {
        status: 200,
        headers: { 'content-length': String(validBytes(path).byteLength) },
      });
    });

    const progress: number[] = [];
    const result = await downloadModel(model, {
      variant: 'wasm',
      onProgress: (event) => progress.push(event.progress),
    });

    expect(result.files).toBe(12);
    expect(result.cached).toBe(false);
    expect(result.bytes).toBeGreaterThan(0);
    expect(calls).toHaveLength(12);
    expect(progress.at(-1)).toBe(1);
    for (let index = 1; index < progress.length; index += 1) {
      expect(progress[index] ?? 0).toBeGreaterThanOrEqual(progress[index - 1] ?? 0);
    }
    expect(caches.get('transformers-cache')?.entries.size).toBe(12);

    // A second run is a no-op, which is what makes retries cheap.
    const again = await downloadModel(model, { variant: 'wasm' });
    expect(again.cached).toBe(true);
    expect(again.bytes).toBe(0);
  });

  it('resumes at the missing file after a partial download', async () => {
    const caches = installCaches();
    const model = getModel('whisper-base-timestamped');
    const cache = new MemoryCache();
    caches.set('transformers-cache', cache);
    seed(cache, `${WHISPER_BASE}/config.json`, 'config.json');

    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      requested.push(input);
      const path = input.replace(`${WHISPER_BASE}/`, '');
      return new Response(validBytes(path), {
        status: 200,
        headers: { 'content-length': String(validBytes(path).byteLength) },
      });
    });

    const result = await downloadModel(model, { variant: 'wasm', retries: 0 });
    expect(result.files).toBe(12);
    expect(requested).not.toContain(`${WHISPER_BASE}/config.json`);
    expect(requested).toHaveLength(11);
  });

  it('refuses to cache the editor shell returned for a missing file', async () => {
    const caches = installCaches();
    const matte = getModel('matte-selfie-multiclass');
    vi.stubGlobal('fetch', async () => new Response('<!doctype html>', { status: 200 }));

    await expect(downloadModel(matte, { retries: 0 })).rejects.toMatchObject({ code: 'corrupt' });
    expect(caches.get('ezdit-models-v2')?.entries.size ?? 0).toBe(0);
  });

  it('falls back to the canonical remote when the bundled copy 404s', async () => {
    installCaches();
    const matte = getModel('matte-selfie-multiclass');
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      requested.push(input);
      if (input.startsWith('/')) return new Response('missing', { status: 404 });
      return new Response(tfliteBytes(), {
        status: 200,
        headers: { 'content-length': String(tfliteBytes().byteLength) },
      });
    });

    const result = await downloadModel(matte, { retries: 0 });
    expect(result.files).toBe(1);
    expect(requested).toEqual(['/models/mediapipe/selfie_multiclass_256x256.tflite', MATTE_REMOTE]);
  });

  it('honours cancellation before the first request', async () => {
    installCaches();
    const matte = getModel('matte-selfie-multiclass');
    const controller = new AbortController();
    controller.abort();
    await expect(downloadModel(matte, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    });
  });

  it('retries a transient network failure', async () => {
    installCaches();
    const matte = getModel('matte-selfie-multiclass');
    let calls = 0;
    vi.stubGlobal('fetch', async () => {
      calls += 1;
      if (calls === 1) throw new TypeError('fetch failed');
      return new Response(tfliteBytes(), {
        status: 200,
        headers: { 'content-length': String(tfliteBytes().byteLength) },
      });
    });

    const result = await downloadModel(matte, { retries: 1 });
    expect(result.files).toBe(1);
    expect(calls).toBeGreaterThanOrEqual(2);
  });

  it('clears cached files, including the legacy bucket', async () => {
    const caches = installCaches();
    const matte = getModel('matte-selfie-multiclass');
    const current = new MemoryCache();
    const legacy = new MemoryCache();
    caches.set('ezdit-models-v2', current);
    caches.set('ezdit-models-v1', legacy);
    seed(current, MATTE_REMOTE, 'selfie_multiclass_256x256.tflite');
    seed(legacy, MATTE_REMOTE, 'selfie_multiclass_256x256.tflite');

    await clearModelCache(matte);
    expect(current.entries.size).toBe(0);
    expect(legacy.entries.size).toBe(0);
  });
});

describe('whisperVariantId', () => {
  it('uses WebGPU when an adapter exists and WASM otherwise', async () => {
    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({}) } });
    await expect(whisperVariantId()).resolves.toBe('webgpu');

    vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => null } });
    await expect(whisperVariantId()).resolves.toBe('wasm');

    vi.stubGlobal('navigator', {});
    await expect(whisperVariantId()).resolves.toBe('wasm');
  });
});

describe('describeModelError', () => {
  it('keeps actionable messages', () => {
    const error = new ModelError('storage', 'Not enough space.');
    expect(describeModelError(error)).toBe('Not enough space.');
  });

  it('explains network and quota failures', () => {
    expect(describeModelError(new TypeError('fetch failed'))).toContain('connection');
    expect(describeModelError(new DOMException('full', 'QuotaExceededError'))).toContain(
      'Not enough browser storage',
    );
    expect(describeModelError(new DOMException('stop', 'AbortError'))).toContain('cancelled');
  });

  it('falls back to a generic message', () => {
    expect(describeModelError('boom')).toContain('could not be loaded');
    expect(describeModelError(new Error('weird'))).toBe('weird');
  });
});
