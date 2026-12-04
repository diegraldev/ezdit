import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { MediaAsset, MediaEngine } from '@/engine/media';
import type { Clip, Project } from '@/state/schema';
import {
  type FilmstripData,
  fromEngineFilmstrip,
  fromEngineWaveform,
  type TimelineMediaSource,
  type WaveformData,
} from './media';

/**
 * Lazy bridge between the timeline and the WS-2 media engine.
 *
 * Filmstrips and peaks are produced in the media worker (no whole-video decode)
 * and cached for the editor session. Assets are resolved from OPFS by the
 * `mediaId` a clip already carries; nothing is copied into the project.
 *
 * Callers can still pass an explicit `media` source (useful in tests and
 * stories); it wins over the automatic engine.
 */

let enginePromise: Promise<MediaEngine> | null = null;

function loadEngine(): Promise<MediaEngine> {
  enginePromise ??= import('@/engine/media')
    .then(({ MediaEngine }) => new MediaEngine())
    .catch((error: unknown) => {
      enginePromise = null;
      throw error;
    });
  return enginePromise;
}

const assetPromises = new Map<string, Promise<MediaAsset | null>>();

async function loadAsset(mediaId: string): Promise<MediaAsset | null> {
  const engine = await loadEngine();
  try {
    return engine.getAsset(mediaId);
  } catch {
    // Not registered yet: resolve the bytes from the local media store.
  }
  const { getMediaBlob } = await import('@/storage/media');
  const file = await getMediaBlob(mediaId);
  if (!file) return null;
  return engine.importFile(file, { id: mediaId });
}

function getAsset(mediaId: string): Promise<MediaAsset | null> {
  const existing = assetPromises.get(mediaId);
  if (existing) return existing;
  const promise = loadAsset(mediaId).catch(() => null);
  assetPromises.set(mediaId, promise);
  // A missing take may be imported later; do not cache the failure forever.
  void promise.then((asset) => {
    if (!asset) assetPromises.delete(mediaId);
  });
  return promise;
}

interface AssetCache {
  filmstrip?: FilmstripData;
  waveforms: Map<string, WaveformData>;
}

const assetCache = new Map<string, AssetCache>();
const loading = new Set<string>();

const listeners = new Set<() => void>();
let cacheVersion = 0;

function subscribeToMedia(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function mediaVersion(): number {
  return cacheVersion;
}

/** Tell the timeline that a filmstrip or waveform became available. */
function emitMediaChange(): void {
  cacheVersion += 1;
  for (const listener of listeners) listener();
}

function cacheFor(mediaId: string): AssetCache {
  const existing = assetCache.get(mediaId);
  if (existing) return existing;
  const created: AssetCache = { waveforms: new Map() };
  assetCache.set(mediaId, created);
  return created;
}

function clampSourceRange(clip: Clip): { start: number; end: number } {
  const start = Math.max(0, Number.isFinite(clip.sourceIn) ? clip.sourceIn : 0);
  const duration = Math.max(0, Number.isFinite(clip.duration) ? clip.duration : 0);
  return { start, end: start + duration };
}

function waveformKey(start: number, end: number): string {
  return `${start.toFixed(3)}:${end.toFixed(3)}`;
}

/** Filmstrip frames that belong to the clip's source window. */
function filmstripForClip(data: FilmstripData, clip: Clip): FilmstripData {
  const { start, end } = clampSourceRange(clip);
  const frames = data.frames.filter((frame) => frame.time >= start && frame.time <= end);
  if (frames.length > 0) return { ...data, frames };
  const midpoint = (start + end) / 2;
  let nearest: (typeof data.frames)[number] | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const frame of data.frames) {
    const distance = Math.abs(frame.time - midpoint);
    if (distance < bestDistance) {
      bestDistance = distance;
      nearest = frame;
    }
  }
  return { ...data, frames: nearest ? [nearest] : [] };
}

async function ensureFilmstrip(mediaId: string): Promise<boolean> {
  const cache = cacheFor(mediaId);
  if (cache.filmstrip) return false;
  const key = `filmstrip:${mediaId}`;
  if (loading.has(key)) return false;
  loading.add(key);
  try {
    const asset = await getAsset(mediaId);
    if (!asset || asset.metadata.kind === 'audio') return false;
    const engine = await loadEngine();
    const filmstrip = await engine.getFilmstrip(mediaId, { count: 12, width: 160 });
    cache.filmstrip = fromEngineFilmstrip(filmstrip);
    return true;
  } catch {
    return false;
  } finally {
    loading.delete(key);
  }
}

async function ensureWaveform(clip: Clip, mediaId: string): Promise<boolean> {
  const { start, end } = clampSourceRange(clip);
  const key = waveformKey(start, end);
  const cache = cacheFor(mediaId);
  if (cache.waveforms.has(key)) return false;
  const loadingKey = `waveform:${mediaId}:${key}`;
  if (loading.has(loadingKey)) return false;
  loading.add(loadingKey);
  try {
    const asset = await getAsset(mediaId);
    if (!asset?.metadata.hasAudio) return false;
    const engine = await loadEngine();
    const waveform = await engine.getWaveform(mediaId, {
      start,
      end,
      buckets: 512,
    });
    cache.waveforms.set(key, fromEngineWaveform(waveform));
    return true;
  } catch {
    return false;
  } finally {
    loading.delete(loadingKey);
  }
}

export function useTimelineMedia(
  injected: TimelineMediaSource | undefined,
  project: Project,
): TimelineMediaSource | undefined {
  useSyncExternalStore(subscribeToMedia, mediaVersion, () => 0);

  const clips = useMemo(() => {
    const result: Clip[] = [];
    for (const track of project.tracks) {
      for (const clip of track.clips) {
        if (clip.mediaId) result.push(clip);
      }
    }
    return result;
  }, [project.tracks]);

  useEffect(() => {
    if (injected || clips.length === 0) return;
    let cancelled = false;
    void (async () => {
      for (const clip of clips) {
        if (cancelled) return;
        const mediaId = clip.mediaId;
        if (!mediaId) continue;
        const tasks =
          clip.kind === 'audio' ? [ensureWaveform(clip, mediaId)] : [ensureFilmstrip(mediaId)];
        const results = await Promise.all(tasks);
        if (!cancelled && results.some(Boolean)) emitMediaChange();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [clips, injected]);

  if (injected) return injected;
  // Rebuilt on each media change; the callbacks read the session cache lazily.
  return {
    filmstrip: (clip) => {
      const mediaId = clip.mediaId;
      if (!mediaId) return undefined;
      const data = assetCache.get(mediaId)?.filmstrip;
      return data ? filmstripForClip(data, clip) : undefined;
    },
    waveform: (clip) => {
      const mediaId = clip.mediaId;
      if (!mediaId) return undefined;
      const { start, end } = clampSourceRange(clip);
      return assetCache.get(mediaId)?.waveforms.get(waveformKey(start, end));
    },
  };
}
