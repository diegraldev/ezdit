import type { Clip } from '@/state/schema';

/**
 * Media hooks owned by WS-2 (media engine). The timeline never decodes video or
 * audio itself: it accepts already-rendered thumbnails and downsampled peaks.
 *
 * Both callbacks are synchronous and cheap; the media engine is expected to
 * keep a cache keyed by clip + media id. Returning `undefined` falls back to the
 * built-in placeholder filmstrip and a deterministic synthetic waveform.
 */
export interface FilmstripFrame {
  /** Offset into the clip source, in seconds. */
  time: number;
  /** Object URL or data URL of a small thumbnail. */
  url: string;
}

export interface FilmstripData {
  frames: readonly FilmstripFrame[];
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
}
