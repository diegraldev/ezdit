import type { AudioCodec, QualityLevel, VideoCodec } from 'mediabunny';
import { collectAudioPlacements } from '@/engine/audio/envelope';
import { cameraAt } from '@/engine/autoedit/autoZoom';
import { reframeSize, sampleReframe } from '@/engine/autoedit/reframe';
import type { ReframeKeyframe, ZoomSegment } from '@/engine/autoedit/types';
import { type Project, projectDuration } from '@/state/schema';
import { ExportError } from './errors';
import type {
  CapabilityOptions,
  ExportAspect,
  ExportAudioSettings,
  ExportContainer,
  ExportFormat,
  ExportHardwarePreference,
  ExportQuality,
  ExportResolution,
  ExportSettings,
} from './types';

export interface ExportSize {
  width: number;
  height: number;
  /** Output aspect ratio (width / height). */
  aspect: number;
}

export interface ExportRangePlan {
  start: number;
  end: number;
  duration: number;
}

export interface ResolvedAudioSettings {
  enabled: boolean;
  bitrate: number;
  sampleRate: number;
  channels: number;
  masterVolume: number;
  chunkSeconds: number;
  decodeSeconds: number;
}

export interface CropBox {
  /** Project pixels. */
  x: number;
  y: number;
  width: number;
  height: number;
}

export type CropSampler = (time: number) => CropBox;

export interface CodecSelection {
  container: ExportContainer;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  hardwareAcceleration: 'prefer-hardware' | 'prefer-software' | 'no-preference';
}

export interface ExportPlan extends ExportSize, ExportRangePlan {
  fps: number;
  frames: number;
  frameDuration: number;
  /** Keyframe path for 9:16 / 1:1, or null for a centred crop. */
  reframe: readonly ReframeKeyframe[] | null;
  /** Crop at the range start. Use `createCropSampler` for time-varying exports. */
  crop: CropBox;
  container: ExportContainer;
  videoCodec: VideoCodec | null;
  audioCodec: AudioCodec | null;
  audio: boolean;
  videoBitrate: number;
  audioBitrate: number;
  audioSampleRate: number;
  audioChannels: number;
  /** Rough size before muxing, for UI estimates and target selection. */
  estimatedBytes: number;
}

const BITS_PER_PIXEL: Record<ExportQuality, number> = {
  low: 0.04,
  medium: 0.07,
  high: 0.1,
  'very-high': 0.14,
  draft: 0.04,
  balanced: 0.1,
  best: 0.14,
};

const MIN_VIDEO_BITRATE = 1_000_000;
const MAX_VIDEO_BITRATE = 80_000_000;

const ASPECT_RATIOS: Record<Exclude<ExportAspect, 'source'>, number> = {
  '16:9': 16 / 9,
  '9:16': 9 / 16,
  '1:1': 1,
};

const RESOLUTIONS: Record<ExportResolution, { short: number; long: number }> = {
  '720p': { short: 720, long: 1280 },
  '1080p': { short: 1080, long: 1920 },
  '4k': { short: 2160, long: 3840 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/** H.264/HEVC require even dimensions; use this for every container. */
export function roundEven(value: number): number {
  const rounded = Math.max(2, Math.round(value));
  return rounded % 2 === 0 ? rounded : rounded - 1;
}

export function aspectRatio(aspect: ExportAspect | undefined, project: Project): number {
  if (!aspect || aspect === 'source') {
    return Math.max(1, project.canvas.width) / Math.max(1, project.canvas.height);
  }
  return ASPECT_RATIOS[aspect];
}

/**
 * Resolve the output size. With no override the short side follows the project
 * height (1080p project → 1080×1920 for 9:16, 1080×1080 for 1:1). A single
 * explicit dimension derives the other from the aspect; two explicit
 * dimensions define the output aspect and are only rounded to even numbers.
 */
export function resolveExportSize(project: Project, settings: ExportSettings): ExportSize {
  const aspect = aspectRatio(settings.aspect, project);
  const explicitWidth = settings.width;
  const explicitHeight = settings.height;

  let width: number;
  let height: number;
  if (explicitWidth !== undefined && explicitHeight !== undefined) {
    width = roundEven(finite(explicitWidth, project.canvas.width));
    height = roundEven(finite(explicitHeight, project.canvas.height));
  } else if (explicitWidth !== undefined) {
    width = roundEven(finite(explicitWidth, project.canvas.width));
    height = roundEven(width / aspect);
  } else if (explicitHeight !== undefined) {
    height = roundEven(finite(explicitHeight, project.canvas.height));
    width = roundEven(height * aspect);
  } else if (settings.resolution && settings.aspect !== undefined && settings.aspect !== 'source') {
    const preset = RESOLUTIONS[settings.resolution];
    if (aspect < 1) {
      width = preset.short;
      height = preset.long;
    } else if (aspect === 1) {
      width = preset.short;
      height = preset.short;
    } else {
      width = preset.long;
      height = preset.short;
    }
  } else if (aspect >= 1) {
    height = roundEven(project.canvas.height);
    width = roundEven(height * aspect);
  } else {
    width = roundEven(project.canvas.height);
    height = roundEven(width / aspect);
  }

  return { width, height, aspect: width / height };
}

export function normalizeFps(fps: number | undefined, fallback: number): number {
  const value = finite(fps, fallback);
  if (!(value > 0))
    throw new ExportError('invalid-range', 'The export frame rate must be positive.');
  return Math.round(clamp(value, 1, 240) * 1000) / 1000;
}

/** Clamp a requested range to the project and reject an empty one. */
export function resolveExportRange(
  project: Project,
  range?: { start?: number; end?: number },
): ExportRangePlan {
  const total = projectDuration(project);
  const start = clamp(finite(range?.start, 0), 0, total);
  const end = clamp(finite(range?.end, total), 0, total);
  if (!(end > start)) {
    throw new ExportError(
      'invalid-range',
      'The export range is empty. Choose a start time before the end time.',
    );
  }
  return { start, end, duration: end - start };
}

/** Number of output frames; the last frame may extend past `end` by < 1/fps. */
export function frameCount(duration: number, fps: number): number {
  if (!(duration > 0) || !(fps > 0)) return 1;
  return Math.max(1, Math.ceil(duration * fps - 1e-6));
}

export function resolveAudioSettings(
  audio: boolean | ExportAudioSettings | undefined,
): ResolvedAudioSettings {
  const enabled = audio !== false;
  const settings = typeof audio === 'object' && audio !== null ? audio : {};
  const channels = Math.round(clamp(finite(settings.channels, 2), 1, 8));
  const defaultBitrate = channels === 1 ? 128_000 : 192_000;
  return {
    enabled,
    bitrate: Math.round(clamp(finite(settings.bitrate, defaultBitrate), 32_000, 512_000)),
    sampleRate: Math.round(clamp(finite(settings.sampleRate, 48_000), 8_000, 192_000)),
    channels,
    masterVolume: clamp(finite(settings.masterVolume, 1), 0, 8),
    chunkSeconds: clamp(finite(settings.chunkSeconds, 0.5), 0.05, 10),
    decodeSeconds: clamp(finite(settings.decodeSeconds, 8), 0.25, 30),
  };
}

/** True when at least one unmuted clip with media contributes audio. */
export function hasAudibleAudio(
  project: Project,
  range?: { start?: number; end?: number },
): boolean {
  if (!range) return collectAudioPlacements(project).length > 0;
  const start = clamp(finite(range.start, 0), 0, projectDuration(project));
  const end = clamp(finite(range.end, projectDuration(project)), 0, projectDuration(project));
  if (!(end > start)) return false;
  return collectAudioPlacements(project, { start, end }).length > 0;
}

/**
 * Sample a crop path. The crop is always exactly the output aspect, so the
 * viewport blit neither stretches nor letterboxes. Default is a centred crop;
 * a keyframe path can follow a reframe plan from `engine/autoedit/reframe`.
 */
export function createCropSampler(
  project: Project,
  width: number,
  height: number,
  keyframes?: readonly ReframeKeyframe[] | null,
): CropSampler {
  const sourceWidth = Math.max(1, project.canvas.width);
  const sourceHeight = Math.max(1, project.canvas.height);
  const aspect = width / height;
  const centres = keyframes && keyframes.length > 0 ? keyframes : null;
  const scratch: ReframeKeyframe = { t: 0, cx: 0.5, cy: 0.5, w: 1, h: 1 };

  if (!centres) {
    const size = reframeSize(sourceWidth, sourceHeight, aspect);
    const fitted = fitCropToSource(
      size.w * sourceWidth,
      size.h * sourceHeight,
      sourceWidth,
      sourceHeight,
      aspect,
    );
    return () => ({
      x: (sourceWidth - fitted.width) / 2,
      y: (sourceHeight - fitted.height) / 2,
      width: fitted.width,
      height: fitted.height,
    });
  }

  return (time: number) => {
    sampleReframe(centres, time, scratch);
    const widthPx = Math.min(scratch.w * sourceWidth, scratch.h * sourceHeight * aspect);
    const fitted = fitCropToSource(widthPx, widthPx / aspect, sourceWidth, sourceHeight, aspect);
    const centreX = clamp(scratch.cx * sourceWidth, 0, sourceWidth);
    const centreY = clamp(scratch.cy * sourceHeight, 0, sourceHeight);
    return {
      x: clamp(centreX - fitted.width / 2, 0, sourceWidth - fitted.width),
      y: clamp(centreY - fitted.height / 2, 0, sourceHeight - fitted.height),
      width: fitted.width,
      height: fitted.height,
    };
  };
}

function fitCropToSource(
  width: number,
  height: number,
  sourceWidth: number,
  sourceHeight: number,
  aspect: number,
): { width: number; height: number } {
  let cropWidth = Math.max(2, width);
  let cropHeight = Math.max(2, height);
  if (cropWidth / cropHeight > aspect) cropWidth = cropHeight * aspect;
  else cropHeight = cropWidth / aspect;
  if (cropWidth > sourceWidth) {
    cropWidth = sourceWidth;
    cropHeight = cropWidth / aspect;
  }
  if (cropHeight > sourceHeight) {
    cropHeight = sourceHeight;
    cropWidth = cropHeight * aspect;
  }
  return { width: cropWidth, height: cropHeight };
}

/**
 * Build a crop path that follows the focus of `project.zooms`. Segments with a
 * fixed focus pin the crop; outside a zoom it returns to the centre. Sampling
 * at 10 Hz keeps the plan small while the spring in the compositor smooths the
 * crop between samples (the export samples exactly at frame times).
 */
export function buildAutoReframe(
  zooms: readonly ZoomSegment[] | undefined,
  duration: number,
  sourceWidth: number,
  sourceHeight: number,
  targetAspect: number,
  sampleRate = 10,
): ReframeKeyframe[] {
  if (!zooms || zooms.length === 0 || !(duration > 0)) return [];
  const size = reframeSize(sourceWidth, sourceHeight, targetAspect);
  const rate = clamp(sampleRate, 2, 120);
  const count = Math.max(2, Math.ceil(duration * rate) + 1);
  const frames: ReframeKeyframe[] = new Array(count);
  for (let index = 0; index < count; index += 1) {
    const t = Math.min(duration, index / rate);
    const camera = cameraAt(zooms, undefined, t);
    const zoomed = camera.scale > 1.02;
    frames[index] = {
      t,
      cx: zoomed ? camera.cx : 0.5,
      cy: zoomed ? camera.cy : 0.5,
      w: size.w,
      h: size.h,
    };
  }
  return frames;
}

export function createExportReframe(
  project: Project,
  width: number,
  height: number,
  reframe: ExportSettings['reframe'],
): readonly ReframeKeyframe[] | null {
  if (reframe === undefined || reframe === 'center') return null;
  if (reframe !== 'auto') return reframe;
  return buildAutoReframe(
    project.zooms,
    projectDuration(project),
    project.canvas.width,
    project.canvas.height,
    width / height,
  );
}

export function estimateVideoBitrate(
  width: number,
  height: number,
  fps: number,
  quality: ExportQuality = 'high',
): number {
  const bitsPerPixel = BITS_PER_PIXEL[quality];
  const raw = Math.max(1, width) * Math.max(1, height) * Math.max(1, fps) * bitsPerPixel;
  return Math.round(clamp(raw, MIN_VIDEO_BITRATE, MAX_VIDEO_BITRATE) / 1000) * 1000;
}

export function resolveVideoBitrate(
  bitrate: number | 'auto' | undefined,
  width: number,
  height: number,
  fps: number,
  quality: ExportQuality = 'high',
): number {
  if (typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate > 0) {
    return Math.round(clamp(bitrate, 100_000, MAX_VIDEO_BITRATE) / 1000) * 1000;
  }
  return estimateVideoBitrate(width, height, fps, quality);
}

export function estimateExportBytes(
  videoBitrate: number,
  audioBitrate: number,
  duration: number,
  audio: boolean,
): number {
  const bits = Math.max(0, videoBitrate) + (audio ? Math.max(0, audioBitrate) : 0);
  return Math.ceil((bits / 8) * Math.max(0, duration) * 1.02) + 128 * 1024;
}

export function qualityLevel(quality: ExportQuality | undefined): QualityLevel {
  if (quality === 'draft') return 'low';
  if (quality === 'balanced') return 'high';
  if (quality === 'best') return 'very-high';
  return quality ?? 'high';
}

/** Settings the capability prober needs, derived from a concrete plan. */
export function capabilityOptions(plan: ExportPlan, settings: ExportSettings): CapabilityOptions {
  return {
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    bitrate: plan.videoBitrate,
    format: settings.format,
    quality: settings.quality,
    hardwareAcceleration: settings.hardwareAcceleration,
    audio: plan.audio,
    audioBitrate: plan.audioBitrate,
    audioSampleRate: plan.audioSampleRate,
    audioChannels: plan.audioChannels,
  };
}

/** Pure planning step used by the dialog and by `exportProject`. */
export function planExport(
  project: Project,
  settings: ExportSettings,
  selection?: CodecSelection,
): ExportPlan {
  const size = resolveExportSize(project, settings);
  const range = resolveExportRange(project, settings.range);
  const fps = normalizeFps(settings.fps, project.canvas.fps);
  const frames = frameCount(range.duration, fps);
  const audioSettings = resolveAudioSettings(settings.audio);
  const placements = collectAudioPlacements(project, range);
  const audio = audioSettings.enabled && placements.length > 0;
  const videoBitrate = resolveVideoBitrate(
    settings.bitrate,
    size.width,
    size.height,
    fps,
    settings.quality,
  );
  const audioBitrate = audioSettings.bitrate;
  const reframe = createExportReframe(project, size.width, size.height, settings.reframe);
  const crop = createCropSampler(project, size.width, size.height, reframe)(range.start);
  const container: ExportContainer =
    selection?.container ?? (settings.format === 'webm' ? 'webm' : 'mp4');

  return {
    width: size.width,
    height: size.height,
    aspect: size.aspect,
    start: range.start,
    end: range.end,
    duration: range.duration,
    fps,
    frames,
    frameDuration: 1 / fps,
    reframe,
    crop,
    container,
    videoCodec: selection?.videoCodec ?? null,
    audioCodec: audio ? (selection?.audioCodec ?? null) : null,
    audio,
    videoBitrate,
    audioBitrate,
    audioSampleRate: audioSettings.sampleRate,
    audioChannels: audioSettings.channels,
    estimatedBytes: estimateExportBytes(videoBitrate, audioBitrate, range.duration, audio),
  };
}

/** Attach the probed codec choice and recompute the size estimate. */
export function applyCodecSelection(plan: ExportPlan, selection: CodecSelection): ExportPlan {
  const audio = plan.audio && selection.audioCodec !== null;
  const audioSampleRate = selection.audioCodec === 'opus' ? 48_000 : plan.audioSampleRate;
  return {
    ...plan,
    container: selection.container,
    videoCodec: selection.videoCodec,
    audioCodec: audio ? selection.audioCodec : null,
    audioSampleRate,
    audio,
    estimatedBytes: estimateExportBytes(plan.videoBitrate, plan.audioBitrate, plan.duration, audio),
  };
}

/** Default filename; the extension follows the muxed container. */
export function exportFilename(projectName: string, container: ExportContainer): string {
  const base = (projectName || 'export')
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || 'export'}.${container === 'mp4' ? 'mp4' : 'webm'}`;
}

export function formatPreference(format: ExportFormat | undefined): ExportFormat {
  return format ?? 'auto';
}

export function hardwarePreference(
  preference: ExportHardwarePreference | undefined,
): 'prefer-hardware' | 'prefer-software' | 'no-preference' {
  if (
    preference === 'prefer-software' ||
    preference === 'prefer-hardware' ||
    preference === 'no-preference'
  ) {
    return preference;
  }
  return 'prefer-hardware';
}

/** Force a user-provided filename to match the final container. */
export function ensureExportExtension(name: string, container: ExportContainer): string {
  const extension = container === 'webm' ? '.webm' : '.mp4';
  const known = /\.(mp4|webm|mov|mkv)$/i.test(name);
  const base = known ? name.slice(0, name.lastIndexOf('.')) : name;
  return `${base}${extension}`;
}
