/**
 * Client for the opt-in desktop companion and the recorder-facing
 * `ExternalTelemetryProvider`.
 *
 * The companion listens on loopback, so the socket is never exposed to the
 * network. The pairing token is auto-detected by the app layer or, as a
 * fallback, supplied by the user; this client does not persist it.
 */

import {
  type ClockEstimate,
  type ClockSample,
  estimateClockOffset,
  serverToLocal,
} from './clockSync';
import { fuseTrack, type VisionSample } from './fuse';
import {
  COMPANION_PROTOCOL_VERSION,
  type CompanionEvent,
  type CompanionHello,
  type CompanionMessage,
  parseCompanionMessage,
} from './protocol';
import { type CapturedSurface, type MonitorGeometry, resolveMonitor } from './screenMap';
import type { TelemetryTrack } from './types';

/** Loopback ports the companion tries first; the PWA probes the same range. */
export const COMPANION_PORTS: readonly number[] = Array.from(
  { length: 10 },
  (_, index) => 47823 + index,
);
const CONNECT_TIMEOUT_MS = 4000;
const MESSAGE_TIMEOUT_MS = 3000;

export interface CompanionClientOptions {
  token: string;
  /** Explicit URL. When absent, ports 47823..47832 are probed in order. */
  url?: string;
  ports?: readonly number[];
  /** Monotonic clock in milliseconds (defaults to `performance.now`). */
  now?: () => number;
  connectTimeoutMs?: number;
}

interface Waiter {
  predicate: (message: CompanionMessage) => boolean;
  resolve: (message: CompanionMessage) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

function readableError(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function openSocket(url: string, timeoutMs: number): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url);
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`timed out connecting to ${url}`));
    }, timeoutMs);
    socket.onopen = () => {
      clearTimeout(timer);
      resolve(socket);
    };
    socket.onerror = () => {
      clearTimeout(timer);
      reject(new Error(`could not reach the ezdit companion at ${url}`));
    };
    socket.onclose = () => {
      clearTimeout(timer);
      reject(new Error(`the ezdit companion at ${url} closed the connection`));
    };
  });
}

export class CompanionClient {
  private readonly options: CompanionClientOptions;
  private readonly now: () => number;
  private socket: WebSocket | null = null;
  private waiters: Waiter[] = [];
  private events: CompanionEvent[] = [];
  private hello: CompanionHello | null = null;
  private clock: ClockEstimate | null = null;
  private nextPing = 1;
  private closed = false;

  constructor(options: CompanionClientOptions) {
    this.options = options;
    this.now = options.now ?? (() => performance.now());
  }

  get info(): CompanionHello | null {
    return this.hello;
  }

  get clockOffset(): number {
    return this.clock?.offset ?? 0;
  }

  /** Connect, read hello, pair and verify the protocol version. */
  async connect(): Promise<CompanionHello> {
    const urls = this.options.url
      ? [this.options.url]
      : (this.options.ports ?? COMPANION_PORTS).map((port) => `ws://127.0.0.1:${port}`);
    let lastError: unknown = null;
    for (const url of urls) {
      let handshakeReached = false;
      try {
        const socket = await openSocket(url, this.options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS);
        this.attach(socket);
        const hello = await this.waitFor<CompanionHello>(
          (message) => message.type === 'hello',
          MESSAGE_TIMEOUT_MS,
        );
        handshakeReached = true;
        if (hello.version !== COMPANION_PROTOCOL_VERSION) {
          throw new Error(
            `companion protocol ${hello.version} is not supported (expected ${COMPANION_PROTOCOL_VERSION})`,
          );
        }
        this.hello = hello;
        socket.send(JSON.stringify({ type: 'pair', token: this.options.token, client: 'ezdit' }));
        const paired = await this.waitFor<{ type: 'paired'; ok: boolean; error?: string }>(
          (message) => message.type === 'paired',
          MESSAGE_TIMEOUT_MS,
        );
        if (!paired.ok) throw new Error(paired.error ?? 'pairing rejected');
        return hello;
      } catch (error) {
        lastError = error;
        this.close();
        // A server answered but rejected us: retrying other ports would just
        // hide the real error (usually a wrong token).
        if (handshakeReached)
          throw error instanceof Error ? error : new Error(readableError(error));
      }
    }
    throw new Error(
      `Desktop companion not found. Start ezdit-companion and allow local network access if the browser asks. (${readableError(lastError)})`,
    );
  }

  /** Ping/pong clock alignment. The median offset is used for every event. */
  async syncClock(samples = 7, spacingMs = 30): Promise<ClockEstimate> {
    const socket = this.requireSocket();
    const collected: ClockSample[] = [];
    for (let index = 0; index < samples; index += 1) {
      const id = this.nextPing++;
      const sentAt = this.now() / 1000;
      const pong = this.waitFor<{ type: 'pong'; id: number; t: number; echo: number }>(
        (message) => message.type === 'pong' && message.id === id,
        MESSAGE_TIMEOUT_MS,
      );
      socket.send(JSON.stringify({ type: 'ping', id, t: sentAt }));
      const answer = await pong;
      collected.push({ sentAt, receivedAt: this.now() / 1000, serverT: answer.t });
      if (index + 1 < samples) {
        await new Promise((resolve) => setTimeout(resolve, spacingMs));
      }
    }
    const estimate = estimateClockOffset(collected);
    if (!estimate) throw new Error('clock sync failed');
    this.clock = estimate;
    return estimate;
  }

  async startSession(): Promise<void> {
    const socket = this.requireSocket();
    const ack = this.waitFor<{ type: 'session'; active: boolean }>(
      (message) => message.type === 'session' && message.active,
      MESSAGE_TIMEOUT_MS,
    );
    socket.send(JSON.stringify({ type: 'session', active: true }));
    await ack;
  }

  /** Stop the session, give the socket a beat to flush, and detach. */
  async stopSession(): Promise<CompanionEvent[]> {
    if (!this.socket || this.closed) return this.events;
    try {
      const ack = this.waitFor<{ type: 'session'; active: boolean }>(
        (message) => message.type === 'session' && !message.active,
        MESSAGE_TIMEOUT_MS,
      );
      this.socket.send(JSON.stringify({ type: 'session', active: false }));
      await ack;
      await new Promise((resolve) => setTimeout(resolve, 40));
    } catch {
      // The socket may already be gone; the buffered events are still valid.
    } finally {
      this.close();
    }
    return this.events;
  }

  /** Convert a companion timestamp to recording-relative seconds. */
  toRecordingTime(serverT: number, t0Ms: number): number {
    return serverToLocal(serverT, this.clockOffset) - t0Ms / 1000;
  }

  close(): void {
    this.closed = true;
    const socket = this.socket;
    this.socket = null;
    if (socket) {
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        // Already closed.
      }
    }
    for (const waiter of this.waiters) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error('companion connection closed'));
    }
    this.waiters = [];
  }

  private attach(socket: WebSocket): void {
    this.closed = false;
    this.socket = socket;
    socket.onmessage = (event: MessageEvent<unknown>) => {
      const message = parseCompanionMessage(event.data);
      if (!message) return;
      if (message.type === 'event') {
        this.events.push(message.event);
        if (this.events.length > 500_000) this.events.splice(0, this.events.length - 500_000);
        return;
      }
      for (let index = 0; index < this.waiters.length; index += 1) {
        const waiter = this.waiters[index];
        if (waiter?.predicate(message)) {
          clearTimeout(waiter.timer);
          this.waiters.splice(index, 1);
          waiter.resolve(message);
          return;
        }
      }
    };
    socket.onclose = () => {
      this.closed = true;
      for (const waiter of this.waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('companion disconnected'));
      }
      this.waiters = [];
    };
  }

  private waitFor<T extends CompanionMessage>(
    predicate: (message: CompanionMessage) => boolean,
    timeoutMs: number,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((waiter) => waiter.timer !== timer);
        reject(new Error('companion did not answer in time'));
      }, timeoutMs);
      this.waiters.push({
        predicate,
        resolve: (message) => resolve(message as T),
        reject,
        timer,
      });
    });
  }

  private requireSocket(): WebSocket {
    if (!this.socket || this.closed) throw new Error('companion is not connected');
    return this.socket;
  }
}

export interface VisionSource {
  samples(): VisionSample[];
}

/** Recorder-facing contract. Times passed to `start` are the recording t0. */
export interface ExternalTelemetryProvider {
  /** `t0` is the recording start on the `performance.now()` clock, in ms. */
  start(t0: number): Promise<void>;
  stop(): Promise<TelemetryTrack>;
}

export interface CompanionProviderOptions {
  token: string;
  url?: string;
  /** Captured monitor in companion coordinate units. */
  monitor?: MonitorGeometry | null;
  /** Captured surface size in physical pixels. */
  captured?: CapturedSurface | null;
  /** Cursor vision tracker, used for Wayland fusion or as a fallback. */
  vision?: VisionSource | null;
  now?: () => number;
  /** When the companion is unavailable, return a vision-only track instead of throwing. */
  allowVisionOnly?: boolean;
}

function monitorFor(
  hello: CompanionHello | null,
  options: CompanionProviderOptions,
): MonitorGeometry | null {
  if (options.monitor) return options.monitor;
  return hello ? resolveMonitor(hello.displays, options.captured ?? null) : null;
}

function surfaceFor(
  monitor: MonitorGeometry | null,
  captured: CapturedSurface | null | undefined,
): CapturedSurface {
  if (captured && captured.width > 0 && captured.height > 0) return captured;
  if (monitor && monitor.width > 0 && monitor.height > 0) {
    return { width: Math.round(monitor.width), height: Math.round(monitor.height) };
  }
  return { width: 1920, height: 1080 };
}

/**
 * Create the provider the recorder can use. It connects on `start`, streams
 * only while the session is active, and fuses relative evdev deltas with
 * cursor-vision samples on `stop`.
 */
export function createExternalTelemetryProvider(
  options: CompanionProviderOptions,
): ExternalTelemetryProvider {
  let client: CompanionClient | null = null;
  let t0 = 0;
  let source: 'companion' | 'vision' = 'companion';
  let width = 1920;
  let height = 1080;
  let monitor: MonitorGeometry | null = null;
  let started = false;

  return {
    async start(recordingStart: number) {
      if (started) return;
      t0 = recordingStart;
      source = 'companion';
      client = new CompanionClient({ token: options.token, url: options.url, now: options.now });
      try {
        const hello = await client.connect();
        monitor = monitorFor(hello, options);
        const surface = surfaceFor(monitor, options.captured);
        width = surface.width;
        height = surface.height;
        await client.syncClock();
        await client.startSession();
        started = true;
      } catch (error) {
        client.close();
        client = null;
        if (!options.vision || options.allowVisionOnly === false) {
          throw error instanceof Error ? error : new Error(readableError(error));
        }
        source = 'vision';
        const surface = surfaceFor(null, options.captured);
        width = surface.width;
        height = surface.height;
        started = true;
      }
    },

    async stop(): Promise<TelemetryTrack> {
      const offset = client?.clockOffset ?? 0;
      let raw: CompanionEvent[] = [];
      if (client && source === 'companion') {
        raw = await client.stopSession();
      }
      client?.close();
      client = null;
      started = false;

      const converted: CompanionEvent[] = [];
      for (const event of raw) {
        const t = event.t - offset - t0 / 1000;
        if (!Number.isFinite(t)) continue;
        converted.push({ ...event, t: Math.max(0, t) });
      }
      const vision: VisionSample[] = [];
      for (const sample of options.vision?.samples() ?? []) {
        const t = sample.t - t0 / 1000;
        if (Number.isFinite(t) && t >= 0) vision.push({ ...sample, t });
      }

      const fusion = fuseTrack(converted, vision, {
        width,
        height,
        monitor,
        pointerScale: 1,
      });

      return {
        version: 1,
        source: source === 'companion' ? 'companion' : 'vision',
        width,
        height,
        events: fusion.events,
      };
    },
  };
}
