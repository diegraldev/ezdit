/** Export presets and estimates. Pure: the dialog and tests share them. */

export type ResolutionId = '720p' | '1080p' | '4k';
export type ExportFps = 30 | 60;
export type QualityId = 'draft' | 'balanced' | 'best';

export interface ExportSettings {
  resolution: ResolutionId;
  fps: ExportFps;
  quality: QualityId;
  filename: string;
}

export interface ResolutionOption {
  id: ResolutionId;
  label: string;
  width: number;
  height: number;
  hint: string;
}

const RES_720: ResolutionOption = {
  id: '720p',
  label: '720p',
  width: 1280,
  height: 720,
  hint: 'Fastest',
};
const RES_1080: ResolutionOption = {
  id: '1080p',
  label: '1080p',
  width: 1920,
  height: 1080,
  hint: 'Recommended',
};
const RES_4K: ResolutionOption = {
  id: '4k',
  label: '4K',
  width: 3840,
  height: 2160,
  hint: 'Largest',
};

export const RESOLUTIONS: ResolutionOption[] = [RES_720, RES_1080, RES_4K];

export const FPS_OPTIONS: Array<{ value: ExportFps; label: string; hint: string }> = [
  { value: 30, label: '30 fps', hint: 'Smaller file' },
  { value: 60, label: '60 fps', hint: 'Smoother motion' },
];

export const QUALITY_OPTIONS: Array<{ id: QualityId; label: string; hint: string }> = [
  { id: 'draft', label: 'Draft', hint: 'Quick review' },
  { id: 'balanced', label: 'Balanced', hint: 'Great default' },
  { id: 'best', label: 'Best', hint: 'Sharper text' },
];

/** Rough bits-per-pixel-per-frame factors for screen content. */
const QUALITY_FACTOR: Record<QualityId, number> = {
  draft: 0.09,
  balanced: 0.16,
  best: 0.26,
};

export function resolutionFor(id: ResolutionId): ResolutionOption {
  return RESOLUTIONS.find((option) => option.id === id) ?? RES_1080;
}

export function qualityLevelFor(id: QualityId): 'low' | 'high' | 'very-high' {
  if (id === 'draft') return 'low';
  if (id === 'best') return 'very-high';
  return 'high';
}

/** Estimated MP4 size in bytes. Deliberately conservative; screen content compresses well. */
export function estimateSizeBytes(
  settings: Pick<ExportSettings, 'resolution' | 'fps' | 'quality'>,
  durationSeconds: number,
): number {
  const { width, height } = resolutionFor(settings.resolution);
  const duration = Math.max(0, durationSeconds);
  const bitsPerSecond = width * height * settings.fps * QUALITY_FACTOR[settings.quality];
  return Math.round((bitsPerSecond * duration) / 8);
}

export function estimateFrameCount(durationSeconds: number, fps: ExportFps): number {
  return Math.max(1, Math.ceil(Math.max(0, durationSeconds) * fps));
}

/** Filesystem-safe MP4 name; keeps unicode letters and collapses separators. */
export function sanitizeFilename(name: string): string {
  const withoutControl = Array.from(name.normalize('NFC'))
    .map((character) => (character.charCodeAt(0) < 32 ? ' ' : character))
    .join('');
  const cleaned = withoutControl
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/[^\p{L}\p{N}._-]+/gu, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^[._-]+|[._-]+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 80);
  const base = cleaned || 'ezdit-export';
  return base.toLowerCase().endsWith('.mp4') ? base : `${base}.mp4`;
}

export function defaultFilename(projectName: string): string {
  return sanitizeFilename(projectName.trim() || 'ezdit-export');
}
