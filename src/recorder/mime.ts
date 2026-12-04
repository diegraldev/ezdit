import type { AssetKind } from './types';

const VIDEO_CANDIDATES = [
  'video/webm;codecs=vp9',
  'video/webm;codecs=vp8',
  'video/webm;codecs=h264',
  'video/webm',
  'video/mp4;codecs=avc1.42E01E',
  'video/mp4',
] as const;

const AUDIO_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4;codecs=mp4a.40.2',
  'audio/mp4',
] as const;

export interface MimeChoice {
  mimeType: string;
  extension: string;
}

export function extensionForMime(mimeType: string): string {
  const value = mimeType.toLowerCase();
  if (value.includes('mp4')) return 'mp4';
  if (value.includes('matroska')) return 'mkv';
  if (value.includes('ogg')) return 'ogg';
  return 'webm';
}

/** Pick the best container/codec the browser actually supports, or `null` to let it decide. */
export function pickRecorderMimeType(
  kind: AssetKind,
  isSupported: (mimeType: string) => boolean,
): MimeChoice | null {
  const audioOnly = kind === 'mic' || kind === 'systemAudio';
  const candidates = audioOnly ? AUDIO_CANDIDATES : VIDEO_CANDIDATES;
  for (const mimeType of candidates) {
    if (isSupported(mimeType)) return { mimeType, extension: extensionForMime(mimeType) };
  }
  return null;
}
