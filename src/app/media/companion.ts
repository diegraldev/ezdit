/**
 * Desktop companion wiring for the recorder.
 *
 * The companion is an opt-in local bridge that streams global mouse telemetry to the PWA. This
 * module owns the persisted pairing settings, the recorder-facing adapter over
 * `createExternalTelemetryProvider`, and the connection probe used by the settings popover.
 * Storage helpers and the adapter are injectable so they stay testable without a browser or a
 * running companion.
 */

import {
  COMPANION_PORTS,
  CompanionClient,
  type CompanionClientOptions,
  type CompanionProviderOptions,
  createExternalTelemetryProvider,
  type ExternalTelemetryProvider,
} from '@/engine/telemetry/companionClient';
import type { CompanionHello } from '@/engine/telemetry/protocol';
import type { TelemetryProvider } from '@/recorder/types';

export const COMPANION_TOKEN_KEY = 'ezdit.companion.token';
export const COMPANION_ENABLED_KEY = 'ezdit.companion.enabled';
/** Short user-facing hint when auto-pair cannot find a running companion. */
export const COMPANION_NOT_RUNNING_MESSAGE =
  'Companion not running — open ezdit companion from your app menu.';
/** Per-recording auto-zoom preference, read by the media library when a take lands. */
export const AUTO_ZOOM_KEY = 'ezdit.recording.autoZoom';
/** How long a single `/pair` probe may take before moving to the next port. */
const DISCOVERY_TIMEOUT_MS = 350;

/** The small slice of `localStorage` these helpers need. */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface CompanionSettings {
  enabled: boolean;
  token: string;
}

function defaultStorage(): KeyValueStorage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function readItem(storage: KeyValueStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

function writeItem(storage: KeyValueStorage | null, key: string, value: string): void {
  if (!storage) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Private mode or a full quota: settings stay in memory for this session.
  }
}

export function loadCompanionSettings(
  storage: KeyValueStorage | null = defaultStorage(),
): CompanionSettings {
  return {
    enabled: readItem(storage, COMPANION_ENABLED_KEY) === 'true',
    token: readItem(storage, COMPANION_TOKEN_KEY) ?? '',
  };
}

export function saveCompanionSettings(
  settings: CompanionSettings,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  writeItem(storage, COMPANION_TOKEN_KEY, settings.token.trim());
  writeItem(storage, COMPANION_ENABLED_KEY, settings.enabled ? 'true' : 'false');
}

/** Auto-zoom defaults on; only an explicit `false` turns it off. */
export function isAutoZoomEnabled(storage: KeyValueStorage | null = defaultStorage()): boolean {
  return readItem(storage, AUTO_ZOOM_KEY) !== 'false';
}

export function saveAutoZoomEnabled(
  enabled: boolean,
  storage: KeyValueStorage | null = defaultStorage(),
): void {
  writeItem(storage, AUTO_ZOOM_KEY, enabled ? 'true' : 'false');
}

export interface DiscoveredCompanion {
  token: string;
  url: string;
  version: number;
  platform: string;
}

export interface CompanionDiscoveryOptions {
  ports?: readonly number[];
  timeoutMs?: number;
  /** Test seam. Defaults to the browser's `fetch`. */
  fetcher?: typeof fetch;
}

function isPairPayload(
  value: unknown,
): value is { token: string; version: number; platform?: unknown } {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.token === 'string' &&
    record.token.trim().length > 0 &&
    typeof record.version === 'number'
  );
}

/**
 * Ask a running companion for its pairing token over the same loopback port.
 *
 * The companion only answers `GET /pair` for the editor origins it already
 * trusts, so the token never becomes readable by a random website. This is what
 * removes the copy/paste step: ezdit probes the same 47823–47832 range it uses
 * for the socket and stores the token it finds.
 */
export async function discoverCompanion(
  options: CompanionDiscoveryOptions = {},
): Promise<DiscoveredCompanion | null> {
  const fetcher = options.fetcher ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetcher) return null;
  const ports = options.ports ?? COMPANION_PORTS;
  const timeoutMs = options.timeoutMs ?? DISCOVERY_TIMEOUT_MS;

  for (const port of ports) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetcher(`http://127.0.0.1:${port}/pair`, {
        signal: controller.signal,
        cache: 'no-store',
      });
      if (!response.ok) continue;
      const payload: unknown = await response.json();
      if (!isPairPayload(payload)) continue;
      return {
        token: payload.token.trim(),
        url: `ws://127.0.0.1:${port}`,
        version: payload.version,
        platform: typeof payload.platform === 'string' ? payload.platform : '',
      };
    } catch {
      // Connection refused, CORS rejection or timeout: try the next port.
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export interface CompanionTelemetryConfig {
  token: string;
  url?: string;
  /** Monotonic clock shared by the adapter and the external provider. */
  now?: () => number;
  /** Test seam. Defaults to the real loopback provider. */
  createProvider?: (options: CompanionProviderOptions) => ExternalTelemetryProvider;
}

/**
 * Adapt the companion's `ExternalTelemetryProvider` to the recorder contract.
 *
 * The external provider expects its `t0` on the `performance.now()` clock, so the adapter starts
 * it at the current monotonic time rather than the epoch timestamp the recorder reports. A failed
 * connection rejects `start`, which lets the session fall back to tab telemetry; `start` is
 * idempotent and `stop` waits for a pending connection before closing it.
 */
export function createCompanionTelemetryProvider(
  config: CompanionTelemetryConfig,
): TelemetryProvider {
  const now = config.now ?? (() => performance.now());
  const create = config.createProvider ?? createExternalTelemetryProvider;
  let instance: ExternalTelemetryProvider | null = null;
  let pending: Promise<void> | null = null;

  return {
    async start(context) {
      if (instance || pending) return;
      const provider = create({
        token: config.token,
        ...(config.url ? { url: config.url } : {}),
        captured: { width: context.width, height: context.height },
        allowVisionOnly: true,
        now,
      });
      instance = provider;
      const starting = provider.start(now()).catch((cause: unknown) => {
        if (instance === provider) instance = null;
        throw cause instanceof Error ? cause : new Error(String(cause));
      });
      pending = starting;
      try {
        await starting;
      } finally {
        if (pending === starting) pending = null;
      }
    },

    async stop() {
      const starting = pending;
      if (starting) {
        try {
          await starting;
        } catch {
          // The start failed and already released the provider.
        }
      }
      const provider = instance;
      instance = null;
      if (!provider) return null;
      return provider.stop();
    },
  };
}

/** The structural subset of `CompanionClient` the probe needs. */
export interface CompanionProbeClient {
  connect(): Promise<CompanionHello>;
  syncClock(samples?: number, spacingMs?: number): Promise<unknown>;
  close(): void;
}

export interface CompanionConnectionOptions {
  token: string;
  url?: string;
  /** Test seam. Defaults to a real loopback client. */
  createClient?: (options: CompanionClientOptions) => CompanionProbeClient;
}

export type CompanionConnectionResult =
  | {
      ok: true;
      message: string;
      version: number;
      platform: string;
      absolute: boolean;
      relative: boolean;
    }
  | { ok: false; message: string };

function readableError(cause: unknown): string {
  if (cause instanceof Error && cause.message) return cause.message;
  const text = String(cause).trim();
  return text || 'The desktop companion did not answer.';
}

/**
 * Connect, pair and sync the clock without recording. Returns a readable status instead of
 * throwing so the settings popover can show it inline. The socket is always closed.
 */
export async function testCompanionConnection(
  options: CompanionConnectionOptions,
): Promise<CompanionConnectionResult> {
  const token = options.token.trim();
  if (!token) {
    return { ok: false, message: COMPANION_NOT_RUNNING_MESSAGE };
  }
  const create =
    options.createClient ?? ((config: CompanionClientOptions) => new CompanionClient(config));
  const client = create({ token, ...(options.url ? { url: options.url } : {}) });
  try {
    const hello = await client.connect();
    await client.syncClock(5, 20);
    const pointer = hello.relative && !hello.absolute ? 'relative + vision' : 'absolute';
    return {
      ok: true,
      message: `Connected · companion v${hello.version} on ${hello.platform} · ${pointer}`,
      version: hello.version,
      platform: hello.platform,
      absolute: hello.absolute,
      relative: hello.relative,
    };
  } catch (cause) {
    return { ok: false, message: readableError(cause) };
  } finally {
    client.close();
  }
}
