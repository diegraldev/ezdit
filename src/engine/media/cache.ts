import { type DBSchema, type IDBPDatabase, openDB } from 'idb';
import type { Filmstrip, Waveform } from './types';

export const MEDIA_CACHE_VERSION = 1;

export interface FilmstripRecord {
  key: string;
  width: number;
  height: number;
  frames: Array<{ time: number; blob: Blob }>;
  createdAt: number;
}

export interface WaveformRecord {
  key: string;
  sampleRate: number;
  channels: number;
  duration: number;
  start: number;
  buckets: number;
  peaks: Float32Array;
  createdAt: number;
}

interface MediaCacheSchema extends DBSchema {
  filmstrips: { key: string; value: FilmstripRecord };
  waveforms: { key: string; value: WaveformRecord };
}

const filmstripMemory = new Map<string, FilmstripRecord>();
const waveformMemory = new Map<string, WaveformRecord>();

let database: Promise<IDBPDatabase<MediaCacheSchema> | null> | null = null;

function db(): Promise<IDBPDatabase<MediaCacheSchema> | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  database ??= openDB<MediaCacheSchema>('ezdit-media-cache', 1, {
    upgrade(instance) {
      if (!instance.objectStoreNames.contains('filmstrips')) {
        instance.createObjectStore('filmstrips', { keyPath: 'key' });
      }
      if (!instance.objectStoreNames.contains('waveforms')) {
        instance.createObjectStore('waveforms', { keyPath: 'key' });
      }
    },
  }).catch(() => null);
  return database;
}

function toFilmstrip(record: FilmstripRecord): Filmstrip {
  return {
    width: record.width,
    height: record.height,
    frames: record.frames.map((frame) => ({ time: frame.time, blob: frame.blob })),
  };
}

function toWaveform(record: WaveformRecord): Waveform {
  return {
    sampleRate: record.sampleRate,
    channels: record.channels,
    duration: record.duration,
    start: record.start,
    buckets: record.buckets,
    peaks: record.peaks,
  };
}

/**
 * Persistent cache for derived media (filmstrips and waveform peaks). Backed by
 * IndexedDB so reopening a project never re-decodes thumbnails; falls back to an
 * in-memory map in environments without IndexedDB.
 */
export class MediaCacheStore {
  async getFilmstrip(key: string): Promise<Filmstrip | null> {
    try {
      const instance = await db();
      const record = instance ? await instance.get('filmstrips', key) : filmstripMemory.get(key);
      return record ? toFilmstrip(record) : null;
    } catch {
      const record = filmstripMemory.get(key);
      return record ? toFilmstrip(record) : null;
    }
  }

  async putFilmstrip(key: string, filmstrip: Filmstrip): Promise<void> {
    const record: FilmstripRecord = {
      key,
      width: filmstrip.width,
      height: filmstrip.height,
      frames: filmstrip.frames.map((frame) => ({ time: frame.time, blob: frame.blob })),
      createdAt: Date.now(),
    };
    filmstripMemory.set(key, record);
    try {
      const instance = await db();
      if (instance) await instance.put('filmstrips', record);
    } catch {
      // Thumbnails are an optimization; the in-memory copy is enough for this session.
    }
  }

  async getWaveform(key: string): Promise<Waveform | null> {
    try {
      const instance = await db();
      const record = instance ? await instance.get('waveforms', key) : waveformMemory.get(key);
      return record ? toWaveform(record) : null;
    } catch {
      const record = waveformMemory.get(key);
      return record ? toWaveform(record) : null;
    }
  }

  async putWaveform(key: string, waveform: Waveform): Promise<void> {
    const record: WaveformRecord = {
      key,
      sampleRate: waveform.sampleRate,
      channels: waveform.channels,
      duration: waveform.duration,
      start: waveform.start,
      buckets: waveform.buckets,
      peaks: waveform.peaks,
      createdAt: Date.now(),
    };
    waveformMemory.set(key, record);
    try {
      const instance = await db();
      if (instance) await instance.put('waveforms', record);
    } catch {
      // Peaks are recomputed on demand if persistence is unavailable.
    }
  }

  /** Forget every derived cached entry for an asset fingerprint. */
  async deleteAsset(fingerprint: string): Promise<void> {
    for (const key of [...filmstripMemory.keys()]) {
      if (key.includes(fingerprint)) filmstripMemory.delete(key);
    }
    for (const key of [...waveformMemory.keys()]) {
      if (key.includes(fingerprint)) waveformMemory.delete(key);
    }

    try {
      const instance = await db();
      if (!instance) return;

      for (const store of ['filmstrips', 'waveforms'] as const) {
        const keys = await instance.getAllKeys(store);
        const matches = keys.filter(
          (key): key is string => typeof key === 'string' && key.includes(fingerprint),
        );
        if (matches.length === 0) continue;
        const transaction = instance.transaction(store, 'readwrite');
        await Promise.all(matches.map((key) => transaction.store.delete(key)));
        await transaction.done;
      }
    } catch {
      // A failed cache purge is harmless; stale entries are keyed by fingerprint.
    }
  }

  async clear(): Promise<void> {
    filmstripMemory.clear();
    waveformMemory.clear();
    try {
      const instance = await db();
      if (!instance) return;
      await instance.clear('filmstrips');
      await instance.clear('waveforms');
    } catch {
      // Ignore storage failures while clearing an optional cache.
    }
  }
}

export function filmstripCacheKey(
  fingerprint: string,
  width: number,
  height: number | undefined,
  times: readonly number[],
  quality = 0.72,
): string {
  const first = times[0] ?? 0;
  const last = times[times.length - 1] ?? 0;
  return `v${MEDIA_CACHE_VERSION}:film:${fingerprint}:${width}x${height ?? 0}:q${Math.round(quality * 100)}:${times.length}:${first.toFixed(3)}-${last.toFixed(3)}`;
}

export function waveformCacheKey(
  fingerprint: string,
  buckets: number,
  start: number,
  end: number,
): string {
  return `v${MEDIA_CACHE_VERSION}:wave:${fingerprint}:${buckets}:${start.toFixed(3)}-${end.toFixed(3)}`;
}
