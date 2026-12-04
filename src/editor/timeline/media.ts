import type { Filmstrip as EngineFilmstrip, Waveform as EngineWaveform } from '@/engine/media';
import type { Clip } from '@/state/schema';

/**
 * Media hooks owned by WS-2 (media engine). The timeline never decodes video or
 * audio itself: it accepts already-rendered thumbnails and downsampled peaks.
 *
 * Both callbacks are synchronous and cheap; the media engine is expected to
 * keep a cache keyed by clip + media id. Returning `undefined` falls back to the
 * built-in placeholder filmstrip and a deterministic synthetic waveform.
 *
 * `fromEngineFilmstrip` / `fromEngineWaveform` adapt the `src/engine/media`
 * types, so wiring the real engine later needs no timeline changes.
 */
export interface FilmstripFrame {
  /** Offset into the clip source, in seconds. */
  time: number;
  /** Object URL or data URL of a small thumbnail. */
  url?: string;
  /** Raw thumbnail; the renderer caches an object URL for it. */
  blob?: Blob;
}

export interface FilmstripData {
  frames: readonly FilmstripFrame[];
  width?: number;
  height?: number;
}

export interface WaveformData {
  /** Normalised peak amplitude 0..1, left to right. */
  peaks: readonly number[];
}

export interface TimelineMediaSource {
  filmstrip?: (clip: Clip) => FilmstripData | undefined;
  waveform?: (clip: Clip) => WaveformData | undefined;
}

export interface TimelineProps {
  media?: TimelineMediaSource;
  /** Initial zoom in pixels per second. */
  initialPixelsPerSecond?: number;
  /** Initial tool; defaults to `select`. */
  initialTool?: 'select' | 'blade';
  /**
   * A media-bin asset was dropped on the timeline. `trackId` is the lane under the pointer, or
   * `null` when the drop landed between lanes; the shell decides the final placement.
   */
  onMediaDrop?: (assetId: string, trackId: string | null, time: number) => void;
  /** Desktop shell: collapse the timeline to its rail. */
  onCollapse?: () => void;
  /** Opens the on-device transcription flow for the caption lane. */
  onGenerateCaptions?: () => void;
}

/** Custom drag type set by the media bin and accepted by the timeline. */
export const MEDIA_ASSET_DRAG_TYPE = 'application/x-ezdit-media-asset';

const objectUrls = new WeakMap<Blob, string>();

/** Resolve a frame to an image URL, caching blob URLs for the media lifetime. */
export function filmstripFrameUrl(frame: FilmstripFrame): string | undefined {
  if (frame.url) return frame.url;
  const blob = frame.blob;
  if (!blob) return undefined;
  const cached = objectUrls.get(blob);
  if (cached) return cached;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
  const url = URL.createObjectURL(blob);
  objectUrls.set(blob, url);
  return url;
}

/** Adapt the WS-2 filmstrip shape (blobs) into timeline frame data. */
export function fromEngineFilmstrip(filmstrip: EngineFilmstrip): FilmstripData {
  return {
    width: filmstrip.width,
    height: filmstrip.height,
    frames: filmstrip.frames.map((frame) => ({ time: frame.time, blob: frame.blob })),
  };
}

/**
 * Adapt WS-2's interleaved min/max PCM peaks into one positive amplitude per
 * bucket, which is what the canvas waveform draws.
 */
export function fromEngineWaveform(waveform: EngineWaveform): WaveformData {
  const peaks: number[] = [];
  for (let index = 0; index < waveform.peaks.length; index += 2) {
    const min = waveform.peaks[index] ?? 0;
    const max = waveform.peaks[index + 1] ?? 0;
    peaks.push(Math.min(1, Math.max(Math.abs(min), Math.abs(max))));
  }
  return { peaks };
}
