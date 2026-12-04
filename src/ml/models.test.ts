import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  baseModelBytes,
  describeModelError,
  formatBytes,
  getModel,
  isWhisperModelCached,
  MODELS,
  ModelError,
  modelFileUrl,
} from './models';

describe('formatBytes', () => {
  it('formats small and large values', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(1024)).toBe('1.00 kB');
    expect(formatBytes(1536)).toBe('1.50 kB');
    expect(formatBytes(169_410_000)).toBe('162 MB');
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

  it('finds known models and rejects unknown ones', () => {
    expect(getModel('matte-selfie-multiclass').kind).toBe('matte');
    expect(getModel('whisper-base-timestamped').kind).toBe('asr');
    expect(() => getModel('nope' as never)).toThrow(ModelError);
  });

  it('joins file URLs with or without a trailing slash', () => {
    const model = getModel('matte-selfie-multiclass');
    const file = model.files[0];
    expect(file).toBeDefined();
    if (!file) return;
    expect(modelFileUrl(model, file)).toBe(`/models/mediapipe/${file.path}`);
    expect(modelFileUrl(model, file, 'https://mirror.example/models/')).toBe(
      `https://mirror.example/models/${file.path}`,
    );
    expect(modelFileUrl(model, { path: 'https://cdn.example/x.bin' })).toBe(
      'https://cdn.example/x.bin',
    );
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

describe('isWhisperModelCached', () => {
  const base = 'https://huggingface.co/onnx-community/whisper-base_timestamped/resolve/main';
  const required = [
    'config.json',
    'generation_config.json',
    'preprocessor_config.json',
    'tokenizer.json',
    'tokenizer_config.json',
  ];

  function cache(urls: string[]): void {
    const keys = new Set(urls.map((path) => `${base}/${path}`));
    vi.stubGlobal('caches', {
      open: async () => ({
        match: async (url: string) =>
          keys.has(url) ? new Response('cached', { status: 200 }) : undefined,
      }),
    });
  }

  afterEach(() => vi.unstubAllGlobals());

  it('accepts the q8 fallback pair used when WebGPU is unavailable', async () => {
    cache([
      ...required,
      'onnx/encoder_model_quantized.onnx',
      'onnx/decoder_model_merged_quantized.onnx',
    ]);
    await expect(isWhisperModelCached()).resolves.toBe(true);
  });

  it('accepts the preferred fp16 + q4 pair', async () => {
    cache([...required, 'onnx/encoder_model_fp16.onnx', 'onnx/decoder_model_merged_q4.onnx']);
    await expect(isWhisperModelCached()).resolves.toBe(true);
  });

  it('rejects partial caches and missing Cache Storage', async () => {
    cache(['onnx/encoder_model_quantized.onnx']);
    await expect(isWhisperModelCached()).resolves.toBe(false);

    vi.unstubAllGlobals();
    await expect(isWhisperModelCached()).resolves.toBe(false);
  });
});
