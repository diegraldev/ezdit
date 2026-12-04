import { describe, expect, it, vi } from 'vitest';
import type { CompanionProviderOptions } from '@/engine/telemetry/companionClient';
import type { CompanionHello } from '@/engine/telemetry/protocol';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import {
  AUTO_ZOOM_KEY,
  COMPANION_ENABLED_KEY,
  COMPANION_NOT_RUNNING_MESSAGE,
  COMPANION_TOKEN_KEY,
  type CompanionProbeClient,
  createCompanionTelemetryProvider,
  discoverCompanion,
  isAutoZoomEnabled,
  type KeyValueStorage,
  loadCompanionSettings,
  saveAutoZoomEnabled,
  saveCompanionSettings,
  testCompanionConnection,
} from './companion';

class MemoryStorage implements KeyValueStorage {
  private readonly items = new Map<string, string>();

  getItem(key: string): string | null {
    return this.items.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.items.set(key, value);
  }
}

function emptyTrack(): TelemetryTrack {
  return { version: 1, source: 'companion', width: 1920, height: 1080, events: [] };
}

const hello: CompanionHello = {
  type: 'hello',
  version: 1,
  platform: 'linux',
  absolute: false,
  relative: true,
  displays: [],
  pairing_required: true,
  session: false,
};

describe('companion settings storage', () => {
  it('defaults to off with no token and auto-zoom on', () => {
    const storage = new MemoryStorage();
    expect(loadCompanionSettings(storage)).toEqual({ enabled: false, token: '' });
    expect(isAutoZoomEnabled(storage)).toBe(true);
  });

  it('keeps the auto-pair hint short and token-free', () => {
    expect(COMPANION_NOT_RUNNING_MESSAGE).toBe(
      'Companion not running — open ezdit companion from your app menu.',
    );
    expect(COMPANION_NOT_RUNNING_MESSAGE.toLowerCase()).not.toContain('token');
  });

  it('persists the enabled flag and trims the token', () => {
    const storage = new MemoryStorage();
    saveCompanionSettings({ enabled: true, token: ' ABCD-2345 ' }, storage);

    expect(storage.getItem(COMPANION_TOKEN_KEY)).toBe('ABCD-2345');
    expect(storage.getItem(COMPANION_ENABLED_KEY)).toBe('true');
    expect(loadCompanionSettings(storage)).toEqual({ enabled: true, token: 'ABCD-2345' });
  });

  it('persists an explicit auto-zoom preference', () => {
    const storage = new MemoryStorage();
    saveAutoZoomEnabled(false, storage);

    expect(storage.getItem(AUTO_ZOOM_KEY)).toBe('false');
    expect(isAutoZoomEnabled(storage)).toBe(false);

    saveAutoZoomEnabled(true, storage);
    expect(isAutoZoomEnabled(storage)).toBe(true);
  });

  it('survives unavailable or throwing storage', () => {
    expect(loadCompanionSettings(null)).toEqual({ enabled: false, token: '' });
    expect(isAutoZoomEnabled(null)).toBe(true);
    expect(() => saveCompanionSettings({ enabled: true, token: 'x' }, null)).not.toThrow();

    const broken: KeyValueStorage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadCompanionSettings(broken)).toEqual({ enabled: false, token: '' });
    expect(isAutoZoomEnabled(broken)).toBe(true);
    expect(() => saveCompanionSettings({ enabled: true, token: 'x' }, broken)).not.toThrow();
  });
});

describe('createCompanionTelemetryProvider', () => {
  it('creates the loopback provider for the captured surface and starts it on the monotonic clock', async () => {
    const track = emptyTrack();
    const start = vi.fn(async () => undefined);
    const stop = vi.fn(async () => track);
    let received: CompanionProviderOptions | null = null;

    const provider = createCompanionTelemetryProvider({
      token: 'ABCD-2345',
      url: 'ws://127.0.0.1:47823',
      now: () => 1234,
      createProvider: (options) => {
        received = options;
        return { start, stop };
      },
    });

    await provider.start({
      surface: 'monitor',
      startedAt: 1_700_000_000_000,
      width: 2560,
      height: 1440,
    });

    expect(received).toMatchObject({
      token: 'ABCD-2345',
      url: 'ws://127.0.0.1:47823',
      captured: { width: 2560, height: 1440 },
      allowVisionOnly: true,
    });
    expect(start).toHaveBeenCalledWith(1234);

    await expect(provider.stop()).resolves.toBe(track);
    expect(stop).toHaveBeenCalledTimes(1);
    await expect(provider.stop()).resolves.toBeNull();
  });

  it('releases a provider that fails to start and stays closed', async () => {
    const stop = vi.fn(async () => emptyTrack());
    const provider = createCompanionTelemetryProvider({
      token: 'ABCD-2345',
      createProvider: () => ({
        start: async () => {
          throw new Error('companion not found');
        },
        stop,
      }),
    });

    await expect(
      provider.start({ surface: 'monitor', startedAt: 0, width: 1920, height: 1080 }),
    ).rejects.toThrow('companion not found');
    await expect(provider.stop()).resolves.toBeNull();
    expect(stop).not.toHaveBeenCalled();
  });
});

describe('discoverCompanion', () => {
  function pairResponse(token: string): Response {
    return new Response(JSON.stringify({ token, version: 1, platform: 'linux-wayland' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  it('finds the first companion and returns its WebSocket URL', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === 'http://127.0.0.1:47824/pair') return pairResponse('ABCD-2345');
      throw new TypeError('connection refused');
    });

    const found = await discoverCompanion({
      ports: [47823, 47824],
      fetcher: fetcher as unknown as typeof fetch,
      timeoutMs: 20,
    });

    expect(found).toEqual({
      token: 'ABCD-2345',
      url: 'ws://127.0.0.1:47824',
      version: 1,
      platform: 'linux-wayland',
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('ignores rejected and malformed responses', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes(':47823')) return new Response('no', { status: 403 });
      if (url.includes(':47824')) return new Response('{"token":""}', { status: 200 });
      return new Response('not json', { status: 200 });
    });

    await expect(
      discoverCompanion({
        ports: [47823, 47824, 47825],
        fetcher: fetcher as unknown as typeof fetch,
        timeoutMs: 20,
      }),
    ).resolves.toBeNull();
  });

  it('stops probing after the first valid companion', async () => {
    const fetcher = vi.fn(async () => pairResponse('WXYZ-2345'));

    const found = await discoverCompanion({
      ports: [47823, 47824, 47825],
      fetcher: fetcher as unknown as typeof fetch,
      timeoutMs: 20,
    });

    expect(found?.token).toBe('WXYZ-2345');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('testCompanionConnection', () => {
  it('reports a readable status and always closes the socket', async () => {
    const close = vi.fn();
    const client: CompanionProbeClient = {
      connect: async () => hello,
      syncClock: async () => ({ offset: 0 }),
      close,
    };

    const result = await testCompanionConnection({
      token: 'ABCD-2345',
      createClient: () => client,
    });

    expect(result).toMatchObject({
      ok: true,
      version: 1,
      platform: 'linux',
      absolute: false,
      relative: true,
    });
    if (result.ok) expect(result.message).toContain('relative + vision');
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('rejects a missing token without opening a socket', async () => {
    const createClient = vi.fn();
    const result = await testCompanionConnection({ token: '   ', createClient });

    expect(result.ok).toBe(false);
    expect(createClient).not.toHaveBeenCalled();
  });

  it('returns the connection error and still closes', async () => {
    const close = vi.fn();
    const result = await testCompanionConnection({
      token: 'ABCD-2345',
      createClient: () => ({
        connect: async () => {
          throw new Error('pairing rejected');
        },
        syncClock: async () => ({ offset: 0 }),
        close,
      }),
    });

    expect(result).toEqual({ ok: false, message: 'pairing rejected' });
    expect(close).toHaveBeenCalledTimes(1);
  });
});
