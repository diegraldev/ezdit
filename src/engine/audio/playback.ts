import { ensureMediaAsset, getMediaEngine } from '@/engine/media/session';
import type { Project } from '@/state/schema';
import {
  audioAudibilityKey,
  audioGainKey,
  audioStructureKey,
  type GainPoint,
  type PlannedAudioClip,
  planAudioSegment,
  planAudioWindow,
  sampleGainEnvelope,
} from './schedule';

/**
 * Web Audio preview playback for the editor transport.
 *
 * The engine never renders React and never decodes synchronously: a transport
 * tick only plans a short window and starts promise-based decodes. Sources are
 * scheduled against the AudioContext clock, so they stay sample-accurate even
 * when the main thread is busy.
 */

/** The plain observable `transport` exposes; kept structural so tests and other
 * hosts can attach without importing the store. */
export interface TransportLike {
  time: number;
  playing: boolean;
  subscribe(listener: () => void): () => void;
}

export interface PreviewAudioOptions {
  /** Master gain, 0..1. Defaults to unity. */
  volume?: number;
  /** How much audio is decoded and scheduled per chunk, in seconds. */
  chunkSeconds?: number;
  /** How far before the next chunk boundary decoding starts, in seconds. */
  preloadSeconds?: number;
  /** Receives human-readable warnings (missing media, unsupported codec). */
  onWarning?: (message: string) => void;
  /** Test seam; defaults to the browser `AudioContext`. */
  createContext?: () => AudioContext | null;
}

/** The slice of `AudioParam` the envelope scheduler needs, for unit tests. */
export interface GainAutomation {
  cancelScheduledValues(startTime: number): void;
  setValueAtTime(value: number, startTime: number): void;
  linearRampToValueAtTime(value: number, endTime: number): void;
}

/**
 * Schedule a piecewise-linear envelope on an AudioParam.
 *
 * `when` is the context time of envelope time 0; `offset` skips that many
 * seconds (used when a decode finished late or an edit happened mid-segment).
 */
export function scheduleGainEnvelope(
  param: GainAutomation,
  envelope: readonly GainPoint[],
  when: number,
  offset = 0,
): void {
  if (envelope.length === 0) return;
  param.cancelScheduledValues(when);
  param.setValueAtTime(sampleGainEnvelope(envelope, offset), when);
  for (const point of envelope) {
    if (point.time <= offset + 1e-4) continue;
    param.linearRampToValueAtTime(point.gain, when + (point.time - offset));
  }
}

/** Cache key for a decoded media window. */
export function audioCacheKey(assetId: string, start: number, end: number): string {
  return `${assetId}@${start.toFixed(3)}-${end.toFixed(3)}`;
}

interface CachedBuffer {
  buffer: AudioBuffer;
  bytes: number;
}

function bufferBytes(buffer: AudioBuffer): number {
  return Math.max(0, buffer.length) * Math.max(1, buffer.numberOfChannels) * 4;
}

/**
 * A tiny LRU for decoded audio windows. Entries are keyed by asset + source
 * range so a 30-minute recording is decoded in chunks, not as one buffer.
 */
export class AudioBufferCache {
  private readonly entries = new Map<string, CachedBuffer>();
  private bytes = 0;

  constructor(
    private readonly maxEntries = 12,
    private readonly maxBytes = 48 * 1024 * 1024,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  get byteLength(): number {
    return this.bytes;
  }

  get(key: string): AudioBuffer | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    this.entries.delete(key);
    this.entries.set(key, entry);
    return entry.buffer;
  }

  set(key: string, buffer: AudioBuffer): void {
    const existing = this.entries.get(key);
    if (existing) {
      this.bytes -= existing.bytes;
      this.entries.delete(key);
    }

    const bytes = bufferBytes(buffer);
    this.entries.set(key, { buffer, bytes });
    this.bytes += bytes;

    while (
      this.entries.size > this.maxEntries ||
      (this.bytes > this.maxBytes && this.entries.size > 1)
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      const evicted = this.entries.get(oldest);
      this.entries.delete(oldest);
      if (evicted) this.bytes -= evicted.bytes;
    }
  }

  clear(): void {
    this.entries.clear();
    this.bytes = 0;
  }
}

interface ActiveSegment {
  clipId: string;
  start: number;
  end: number;
  /** Context time that maps to `start`. */
  contextStart: number;
  /** Context time where the source stops. */
  contextEnd: number;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

interface Anchor {
  transportTime: number;
  contextTime: number;
}

type AudioContextConstructor = new (options?: AudioContextOptions) => AudioContext;

const START_LEAD_SECONDS = 0.08;
const MIN_START_LEAD_SECONDS = 0.005;
const SEEK_DRIFT_SECONDS = 0.2;
const MAX_CHUNKS_PER_TICK = 3;

function resolveAudioContext(): AudioContextConstructor | null {
  const scope = globalThis as typeof globalThis & {
    webkitAudioContext?: AudioContextConstructor;
  };
  const AudioContextClass = scope.AudioContext ?? scope.webkitAudioContext;
  return typeof AudioContextClass === 'function' ? AudioContextClass : null;
}

function clampVolume(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(Math.max(value, 0), 1);
}

function describeError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return 'The audio could not be decoded.';
}

/**
 * Preview audio engine. Construct one per editor session, call `setProject`
 * with the current document and `attach(transport)`; dispose on unmount.
 *
 * The AudioContext is created lazily on the first play so importing the module
 * (and rendering the app) never touches Web Audio.
 */
export class PreviewAudio {
  private readonly cache = new AudioBufferCache();
  private readonly onWarning?: (message: string) => void;
  private readonly contextFactory?: () => AudioContext | null;
  private readonly chunkSeconds: number;
  private readonly preloadSeconds: number;

  private project: Project | null = null;
  private transport: TransportLike | null = null;
  private unsubscribe: (() => void) | null = null;
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private masterVolume: number;
  private anchor: Anchor | null = null;
  private nextChunkTime = 0;
  private generation = 0;
  private playing = false;
  private starting = false;
  private resumePromise: Promise<boolean> | null = null;
  private disposed = false;

  private readonly active = new Set<ActiveSegment>();
  private readonly decoding = new Map<string, Promise<AudioBuffer | null>>();
  private readonly warned = new Set<string>();
  private decodeAbort: AbortController | null = null;

  private structureKey = '';
  private audibilityKey = '';
  private gainKey = '';

  constructor(options: PreviewAudioOptions = {}) {
    this.onWarning = options.onWarning;
    this.contextFactory = options.createContext;
    this.masterVolume = clampVolume(options.volume ?? 1);
    this.chunkSeconds = Math.max(1, options.chunkSeconds ?? 10);
    this.preloadSeconds = Math.max(0, options.preloadSeconds ?? 2.5);
  }

  /** Start reacting to transport play/pause/seek. Safe to call once. */
  attach(transport: TransportLike): void {
    if (this.disposed || this.transport === transport) return;
    this.detach();
    this.transport = transport;
    this.unsubscribe = transport.subscribe(this.onTransport);
    if (transport.playing) {
      this.playing = true;
      void this.begin();
    }
  }

  /** Stop reacting to the transport and silence every scheduled source. */
  detach(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.transport = null;
    this.playing = false;
    this.halt();
  }

  /**
   * Feed a new document. Timing/mute/solo changes restart scheduling cleanly;
   * pure level/fade edits are applied to the live GainNodes without a gap.
   */
  setProject(project: Project): void {
    if (this.disposed) return;
    const previous = this.project;
    this.project = project;

    const structureKey = audioStructureKey(project);
    const audibilityKey = audioAudibilityKey(project);
    const gainKey = audioGainKey(project);
    const structureChanged = structureKey !== this.structureKey;
    const audibilityChanged = audibilityKey !== this.audibilityKey;
    const gainChanged = gainKey !== this.gainKey;

    this.structureKey = structureKey;
    this.audibilityKey = audibilityKey;
    this.gainKey = gainKey;

    if (!previous || !this.playing) return;
    if (structureChanged || audibilityChanged) {
      void this.begin();
    } else if (gainChanged) {
      this.refreshGains();
    }
  }

  /** Change the master output level (0..1). */
  setVolume(volume: number): void {
    this.masterVolume = clampVolume(volume);
    const context = this.context;
    const master = this.master;
    if (!context || !master) return;
    master.gain.setTargetAtTime(this.masterVolume, context.currentTime, 0.01);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.transport = null;
    this.playing = false;
    this.halt();

    this.generation += 1;
    this.decoding.clear();
    this.cache.clear();

    const context = this.context;
    this.context = null;
    this.master = null;
    if (context && context.state !== 'closed') {
      void context.close().catch(() => {
        // Closing an already-closed context is harmless.
      });
    }
  }

  private readonly onTransport = (): void => {
    const transport = this.transport;
    if (!transport || this.disposed) return;

    if (!transport.playing) {
      if (this.playing) {
        this.playing = false;
        this.halt();
      }
      return;
    }

    if (!this.playing) {
      this.playing = true;
      void this.begin();
      return;
    }

    const context = this.context;
    if (!context) return;
    if (!this.anchor) {
      if (context.state === 'running' && !this.starting) void this.begin();
      return;
    }
    if (context.state !== 'running') {
      this.resumeContext(context);
      return;
    }

    const drift = this.timelineTime() - transport.time;
    if (Math.abs(drift) > SEEK_DRIFT_SECONDS) {
      void this.begin();
      return;
    }

    let scheduled = 0;
    while (
      scheduled < MAX_CHUNKS_PER_TICK &&
      transport.time + this.preloadSeconds >= this.nextChunkTime
    ) {
      this.scheduleChunk(this.nextChunkTime);
      scheduled += 1;
    }
  };

  private async begin(): Promise<void> {
    if (this.starting) return;
    this.starting = true;
    try {
      this.generation += 1;
      const generation = this.generation;
      this.stopNodes();
      this.decodeAbort?.abort();
      this.anchor = null;
      const abort = new AbortController();
      this.decodeAbort = abort;

      const context = await this.ensureContext();
      if (!context || generation !== this.generation || this.disposed) return;
      if (context.state === 'suspended') {
        const resumed = await this.resumeContext(context);
        if (!resumed || generation !== this.generation || this.disposed) return;
      }

      const transport = this.transport;
      if (!transport?.playing) return;

      const start = Math.max(0, Number.isFinite(transport.time) ? transport.time : 0);
      this.anchor = {
        transportTime: start,
        contextTime: context.currentTime + START_LEAD_SECONDS,
      };
      this.nextChunkTime = start;
      this.scheduleChunk(start);
    } finally {
      this.starting = false;
    }
  }

  private async ensureContext(): Promise<AudioContext | null> {
    if (this.context && this.context.state !== 'closed') return this.context;
    if (this.context) {
      this.context = null;
      this.master = null;
    }

    let context: AudioContext | null = null;
    try {
      if (this.contextFactory) {
        context = this.contextFactory();
      } else {
        const Constructor = resolveAudioContext();
        if (!Constructor) {
          this.warnOnce('unsupported', 'Preview audio is not supported in this browser.');
          return null;
        }
        context = new Constructor({ latencyHint: 'interactive' });
      }
    } catch (error) {
      this.warnOnce('context', `Preview audio could not start. ${describeError(error)}`);
      return null;
    }

    if (!context) {
      this.warnOnce('unsupported', 'Preview audio is not supported in this browser.');
      return null;
    }

    const master = context.createGain();
    master.gain.value = this.masterVolume;
    master.connect(context.destination);
    this.context = context;
    this.master = master;
    return context;
  }

  private resumeContext(context: AudioContext): Promise<boolean> {
    if (this.resumePromise) return this.resumePromise;
    this.resumePromise = context
      .resume()
      .then(() => true)
      .catch((error: unknown) => {
        this.warnOnce('resume', `Preview audio could not start. ${describeError(error)}`);
        return false;
      })
      .finally(() => {
        this.resumePromise = null;
      });
    return this.resumePromise;
  }

  private halt(): void {
    this.generation += 1;
    this.decodeAbort?.abort();
    this.decodeAbort = null;
    this.anchor = null;
    this.stopNodes();
    this.suspendContext();
  }

  private stopNodes(): void {
    for (const segment of this.active) {
      segment.source.onended = null;
      try {
        segment.source.stop();
      } catch {
        // A source that never started cannot be stopped; disconnecting is enough.
      }
      segment.source.disconnect();
      segment.gain.disconnect();
    }
    this.active.clear();
  }

  private suspendContext(): void {
    const context = this.context;
    if (context?.state !== 'running') return;
    void context.suspend().catch(() => {
      // Suspension is an optimisation; playback still works without it.
    });
  }

  private timelineTime(): number {
    const anchor = this.anchor;
    const context = this.context;
    if (!anchor || !context) return this.transport?.time ?? 0;
    return anchor.transportTime + (context.currentTime - anchor.contextTime);
  }

  private scheduleChunk(from: number): void {
    const project = this.project;
    if (!project) return;

    const start = Math.max(0, from);
    this.nextChunkTime = start + this.chunkSeconds;
    const plan = planAudioWindow(project, start, this.chunkSeconds);
    const generation = this.generation;
    const signal = this.decodeAbort?.signal;
    for (const planned of plan.clips) {
      void this.scheduleSegment(planned, generation, signal);
    }
  }

  private async scheduleSegment(
    planned: PlannedAudioClip,
    generation: number,
    signal?: AbortSignal,
  ): Promise<void> {
    const buffer = await this.decodeRange(
      planned.assetId,
      planned.clipName,
      planned.sourceStart,
      planned.sourceEnd,
      signal,
    );
    const context = this.context;
    if (!buffer || !context || generation !== this.generation || this.disposed || !this.playing) {
      return;
    }

    // The project may have changed while the decoder ran. Re-plan against the
    // current document so the node uses the latest levels without restarting.
    const project = this.project;
    const anchor = this.anchor;
    if (!project || !anchor) return;
    const segment = planAudioSegment(project, planned.clipId, planned.start, planned.end);
    if (!segment) return;

    const mapped = anchor.contextTime + (segment.start - anchor.transportTime);
    const when = Math.max(mapped, context.currentTime + MIN_START_LEAD_SECONDS);
    const late = Math.max(0, when - mapped);
    if (late >= segment.duration) return;

    const firstSample = Math.floor(planned.sourceStart * buffer.sampleRate) / buffer.sampleRate;
    const sourceShift = Math.max(0, segment.sourceStart - planned.sourceStart);
    const bufferOffset = Math.max(0, planned.sourceStart - firstSample) + sourceShift + late;
    const available = buffer.duration - bufferOffset;
    if (!(available > 0.001)) return;

    const playLength = Math.min(segment.duration - late, available);
    if (!(playLength > 0.001)) return;

    const gain = context.createGain();
    gain.gain.value = 0;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(gain);
    gain.connect(this.master ?? context.destination);
    scheduleGainEnvelope(gain.gain, segment.envelope, when, late);

    const active: ActiveSegment = {
      clipId: segment.clipId,
      start: segment.start,
      end: segment.end,
      contextStart: when - late,
      contextEnd: when - late + segment.duration,
      source,
      gain,
    };
    this.active.add(active);
    source.onended = () => {
      this.active.delete(active);
      source.disconnect();
      gain.disconnect();
    };

    try {
      source.start(when, bufferOffset, playLength);
    } catch {
      this.active.delete(active);
      source.disconnect();
      gain.disconnect();
    }
  }

  private refreshGains(): void {
    const context = this.context;
    const project = this.project;
    if (!context || !project || !this.anchor) return;

    const now = context.currentTime;
    const nowTimeline = this.timelineTime();
    for (const segment of [...this.active]) {
      if (segment.contextEnd <= now) continue;
      const from = Math.max(segment.start, nowTimeline);
      if (from >= segment.end - 1e-3) continue;

      const fresh = planAudioSegment(project, segment.clipId, from, segment.end);
      if (!fresh) {
        this.fadeOut(segment, context);
        continue;
      }

      const mapped = segment.contextStart + (from - segment.start);
      const when = Math.max(mapped, now + MIN_START_LEAD_SECONDS);
      const offset = Math.max(0, when - mapped);
      if (offset >= fresh.duration) continue;
      scheduleGainEnvelope(segment.gain.gain, fresh.envelope, when, offset);
    }
  }

  private fadeOut(segment: ActiveSegment, context: AudioContext): void {
    const now = context.currentTime;
    segment.gain.gain.cancelScheduledValues(now);
    segment.gain.gain.setValueAtTime(segment.gain.gain.value, now);
    segment.gain.gain.linearRampToValueAtTime(0, now + 0.02);
    segment.source.onended = () => {
      segment.source.disconnect();
      segment.gain.disconnect();
    };
    try {
      segment.source.stop(now + 0.03);
    } catch {
      // Already stopped.
    }
    this.active.delete(segment);
  }

  private decodeRange(
    assetId: string,
    clipName: string,
    start: number,
    end: number,
    signal?: AbortSignal,
  ): Promise<AudioBuffer | null> {
    if (!(end > start)) return Promise.resolve(null);
    const key = audioCacheKey(assetId, start, end);
    const cached = this.cache.get(key);
    if (cached) return Promise.resolve(cached);

    const pending = this.decoding.get(key);
    if (pending) return pending;

    const task = (async (): Promise<AudioBuffer | null> => {
      try {
        const asset = await ensureMediaAsset(assetId);
        if (!asset) {
          this.warnOnce(
            `missing:${assetId}`,
            `Audio for "${clipName}" is missing from local storage.`,
          );
          return null;
        }
        if (!asset.metadata.hasAudio) return null;
        if (signal?.aborted) return null;

        const engine = await getMediaEngine();
        const buffer = await engine.decodeAudio(assetId, { start, end, signal });
        if (signal?.aborted) return null;
        this.cache.set(key, buffer);
        return buffer;
      } catch (error) {
        if (!signal?.aborted) {
          this.warnOnce(
            `decode:${assetId}`,
            `Could not play audio for "${clipName}". ${describeError(error)}`,
          );
        }
        return null;
      } finally {
        this.decoding.delete(key);
      }
    })();

    this.decoding.set(key, task);
    return task;
  }

  private warnOnce(key: string, message: string): void {
    if (this.warned.has(key)) return;
    this.warned.add(key);
    this.onWarning?.(message);
  }
}
