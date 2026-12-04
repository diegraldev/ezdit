export type MediaKind = 'video' | 'image' | 'audio';

export interface MediaAsset {
  id: string;
  name: string;
  kind: MediaKind;
  size: number;
  mimeType: string;
  /** Object URL for local preview. Revoked when the asset is removed. */
  url: string;
  thumbnailUrl?: string;
  duration?: number;
  width?: number;
  height?: number;
  addedAt: number;
  source: 'import' | 'voiceover';
}

export interface VoiceoverTake {
  blob: Blob;
  /** Measured recording length in seconds. */
  duration: number;
  name: string;
}

/** Custom drag type other surfaces (timeline) can accept without importing app code. */
export const MEDIA_ASSET_DRAG_TYPE = 'application/x-ezdit-media-asset';

const VIDEO_EXTENSIONS = ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'];
const IMAGE_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg'];
const AUDIO_EXTENSIONS = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'opus'];

function extensionOf(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot === -1 ? '' : name.slice(dot + 1).toLowerCase();
}

/** Media kind from MIME type, with an extension fallback for files with empty types. */
export function mediaKindFor(file: { type: string; name: string }): MediaKind | null {
  if (file.type.startsWith('video/')) return 'video';
  if (file.type.startsWith('image/')) return 'image';
  if (file.type.startsWith('audio/')) return 'audio';
  const extension = extensionOf(file.name);
  if (VIDEO_EXTENSIONS.includes(extension)) return 'video';
  if (IMAGE_EXTENSIONS.includes(extension)) return 'image';
  if (AUDIO_EXTENSIONS.includes(extension)) return 'audio';
  return null;
}

export function isSupportedMediaFile(file: { type: string; name: string }): boolean {
  return mediaKindFor(file) !== null;
}

/** Accept string for the hidden file input. */
export const MEDIA_ACCEPT = 'video/*,image/*,audio/*';

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  return `${value >= 10 || exponent === 0 ? Math.round(value) : value.toFixed(1)} ${
    units[exponent] ?? 'B'
  }`;
}

export function formatDuration(seconds: number | undefined): string | null {
  if (seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return null;
  const total = Math.round(seconds);
  const minutes = Math.floor(total / 60);
  const secs = total % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}:${String(minutes % 60).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${minutes}:${String(secs).padStart(2, '0')}`;
}

/** Strip the extension for a cleaner clip label. */
export function baseName(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

/** One-line metadata label for cards and the selected-asset footer. */
export function assetSubtitle(asset: MediaAsset): string {
  const parts = [formatBytes(asset.size)];
  const duration = formatDuration(asset.duration);
  if (duration) parts.unshift(duration);
  return parts.join(' · ');
}
