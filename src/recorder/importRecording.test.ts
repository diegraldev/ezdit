import { describe, expect, it, vi } from 'vitest';
import { importRecordingAssets, type RecordedSources } from './importRecording';
import type { AssetKind, RecordedAsset } from './types';

function recorded(
  kind: AssetKind,
  id: string,
  overrides: Partial<RecordedAsset> = {},
): RecordedAsset {
  return {
    id,
    kind,
    mimeType: kind === 'mic' || kind === 'systemAudio' ? 'audio/webm' : 'video/webm',
    fileName: `${id}.webm`,
    bytes: 1_024,
    duration: 12,
    stored: 'opfs',
    ...overrides,
  };
}

function sources(overrides: Partial<RecordedSources> = {}): RecordedSources {
  return {
    screen: recorded('screen', 'take-screen'),
    ...overrides,
  };
}

describe('importRecordingAssets', () => {
  it('imports each source in a stable order with the recorded media id', async () => {
    const result = sources({
      screen: recorded('screen', 'take-screen'),
      webcam: recorded('webcam', 'take-webcam'),
      mic: recorded('mic', 'take-mic'),
      systemAudio: recorded('systemAudio', 'take-system'),
    });
    const files = new Map<string, File>([
      ['take-screen', new File(['screen'], 'screen.webm', { type: 'video/webm' })],
      ['take-webcam', new File(['camera'], 'camera.webm', { type: 'video/webm' })],
      ['take-mic', new File(['mic'], 'mic.webm', { type: 'audio/webm' })],
      ['take-system', new File(['system'], 'system.webm', { type: 'audio/webm' })],
    ]);
    const importFile = vi.fn(async (file: File, options?: { id?: string }) => ({
      id: options?.id ?? 'unknown',
      name: file.name,
    }));

    const imported = await importRecordingAssets(result, { importFile }, async (asset) => {
      return files.get(asset.id) ?? null;
    });

    expect(importFile.mock.calls.map((call) => call[1]?.id)).toEqual([
      'take-screen',
      'take-webcam',
      'take-mic',
      'take-system',
    ]);
    expect(imported.imported.map((entry) => entry.kind)).toEqual([
      'screen',
      'webcam',
      'mic',
      'systemAudio',
    ]);
    expect(imported.imported[0]?.media).toEqual({ id: 'take-screen', name: 'screen.webm' });
    expect(imported.imported[2]?.media).toEqual({ id: 'take-mic', name: 'mic.webm' });
    expect(imported.missing).toEqual([]);
    expect(imported.failed).toEqual([]);
  });

  it('reports missing bytes without stopping the remaining sources', async () => {
    const result = sources({
      webcam: recorded('webcam', 'take-webcam', { stored: 'memory' }),
      mic: recorded('mic', 'take-mic'),
    });
    const importFile = vi.fn(async (file: File) => ({ name: file.name }));

    const imported = await importRecordingAssets(result, { importFile }, async (asset) =>
      asset.kind === 'webcam'
        ? null
        : new File([asset.kind], `${asset.kind}.webm`, { type: asset.mimeType }),
    );

    expect(imported.imported.map((entry) => entry.kind)).toEqual(['screen', 'mic']);
    expect(imported.missing.map((asset) => asset.kind)).toEqual(['webcam']);
    expect(importFile).toHaveBeenCalledTimes(2);
  });

  it('keeps a usable screen recording when the webcam probe fails', async () => {
    const result = sources({
      webcam: recorded('webcam', 'take-webcam'),
    });
    const importFile = vi.fn(async (file: File) => {
      if (file.name.toLowerCase().startsWith('camera')) throw new Error('unsupported codec');
      return { name: file.name };
    });

    const imported = await importRecordingAssets(result, { importFile }, async (asset) => {
      return new File(['bytes'], asset.kind === 'webcam' ? 'camera.webm' : 'screen.webm');
    });

    expect(imported.imported.map((entry) => entry.kind)).toEqual(['screen']);
    expect(imported.failed).toHaveLength(1);
    expect(imported.failed[0]?.kind).toBe('webcam');
    expect(imported.failed[0]?.error).toBeInstanceOf(Error);
  });

  it('turns a rejected file read into a missing asset', async () => {
    const imported = await importRecordingAssets(sources(), { importFile: vi.fn() }, async () => {
      throw new Error('OPFS went away');
    });

    expect(imported.imported).toEqual([]);
    expect(imported.missing.map((asset) => asset.id)).toEqual(['take-screen']);
  });
});
