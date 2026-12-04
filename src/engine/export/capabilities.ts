import {
  type AudioCodec,
  canEncodeAudio,
  canEncodeVideo,
  Mp4OutputFormat,
  Quality,
  type VideoCodec,
  WebMOutputFormat,
} from 'mediabunny';
import { qualityLevel, resolveVideoBitrate } from './plan';
import type {
  CapabilityOptions,
  ExportCapabilities,
  ExportContainer,
  ExportFormat,
  ExportQuality,
  ProbedCodecPlan,
} from './types';

export interface CodecCandidateSpec {
  container: ExportContainer;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec | null;
  label: string;
}

type Hardware = 'prefer-hardware' | 'prefer-software' | 'no-preference';

const CANDIDATES: CodecCandidateSpec[] = [
  { container: 'mp4', videoCodec: 'avc', audioCodec: 'aac', label: 'MP4 · H.264 + AAC' },
  { container: 'mp4', videoCodec: 'hevc', audioCodec: 'aac', label: 'MP4 · HEVC + AAC' },
  { container: 'webm', videoCodec: 'vp9', audioCodec: 'opus', label: 'WebM · VP9 + Opus' },
  { container: 'webm', videoCodec: 'av1', audioCodec: 'opus', label: 'WebM · AV1 + Opus' },
  { container: 'mp4', videoCodec: 'av1', audioCodec: 'aac', label: 'MP4 · AV1 + AAC' },
];

const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const DEFAULT_FPS = 60;

const capabilityCache = new Map<string, Promise<ExportCapabilities>>();

/**
 * Ordered encoder candidates for a container preference. `auto` prefers MP4
 * with H.264/AAC, then the WebM fallback, matching the product contract.
 */
export function planCodecCandidates(
  format: ExportFormat | undefined,
  audio: boolean,
): CodecCandidateSpec[] {
  const preferred = format ?? 'auto';
  return CANDIDATES.filter((candidate) => {
    if (preferred !== 'auto' && candidate.container !== preferred) return false;
    return audio ? candidate.audioCodec !== null : true;
  }).map((candidate) => ({
    ...candidate,
    audioCodec: audio ? candidate.audioCodec : null,
    label: audio
      ? candidate.label
      : `${candidate.container.toUpperCase()} · ${candidate.videoCodec.toUpperCase()}`,
  }));
}

/** First candidate whose video and audio encoders both accepted the config. */
export function selectSupportedPlan(candidates: ProbedCodecPlan[]): ProbedCodecPlan | null {
  for (const candidate of candidates) {
    if (candidate.videoSupported && (candidate.audioCodec === null || candidate.audioSupported)) {
      return candidate;
    }
  }
  return null;
}

function hardwareCandidates(preference: CapabilityOptions['hardwareAcceleration']): Hardware[] {
  if (preference === 'prefer-software') return ['prefer-software', 'no-preference'];
  if (preference === 'no-preference') return ['no-preference'];
  return ['prefer-hardware', 'no-preference'];
}

function supportsContainer(
  container: ExportContainer,
  video: VideoCodec,
  audio: AudioCodec | null,
): boolean {
  const format = container === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat();
  const codecs = format.getSupportedCodecs();
  return codecs.includes(video) && (audio === null || codecs.includes(audio));
}

function videoQuality(
  bitrate: number | 'auto' | undefined,
  quality: ExportQuality | undefined,
): Quality {
  if (typeof bitrate === 'number' && Number.isFinite(bitrate) && bitrate > 0) {
    return new Quality({ bitrate: Math.round(bitrate), bitrateMode: 'variable' });
  }
  return new Quality(qualityLevel(quality));
}

function audioQuality(bitrate: number | undefined, channels: number): Quality {
  const target = bitrate ?? (channels === 1 ? 128_000 : 192_000);
  return new Quality({ bitrate: Math.round(target) });
}

async function probeCandidate(
  spec: CodecCandidateSpec,
  options: CapabilityOptions,
  width: number,
  height: number,
  fps: number,
): Promise<ProbedCodecPlan> {
  let hardware: Hardware = hardwareCandidates(options.hardwareAcceleration)[0] ?? 'no-preference';
  let videoSupported = false;
  for (const candidate of hardwareCandidates(options.hardwareAcceleration)) {
    const supported = await canEncodeVideo(spec.videoCodec, {
      width,
      height,
      frameRate: fps,
      quality: videoQuality(options.bitrate, options.quality),
      hardwareAcceleration: candidate,
    }).catch(() => false);
    if (supported) {
      videoSupported = true;
      hardware = candidate;
      break;
    }
  }

  let audioSupported = spec.audioCodec === null;
  if (spec.audioCodec && options.audio !== false) {
    const channels = Math.round(options.audioChannels ?? 2);
    audioSupported = await canEncodeAudio(spec.audioCodec, {
      numberOfChannels: channels,
      sampleRate:
        spec.audioCodec === 'opus' ? 48_000 : Math.round(options.audioSampleRate ?? 48_000),
      quality: audioQuality(options.audioBitrate, channels),
    }).catch(() => false);
  }

  return {
    container: spec.container,
    videoCodec: spec.videoCodec,
    audioCodec: spec.audioCodec,
    label: spec.label,
    videoSupported,
    audioSupported,
    hardwareAcceleration: hardware,
  };
}

function unavailableCandidates(
  format: ExportFormat | undefined,
  audio: boolean,
): ProbedCodecPlan[] {
  return planCodecCandidates(format, audio).map((spec) => ({
    container: spec.container,
    videoCodec: spec.videoCodec,
    audioCodec: spec.audioCodec,
    label: spec.label,
    videoSupported: false,
    audioSupported: spec.audioCodec === null,
    hardwareAcceleration: 'no-preference',
  }));
}

function notesFor(
  capabilities: Omit<ExportCapabilities, 'notes'>,
  options: CapabilityOptions,
): string[] {
  const notes: string[] = [];
  if (!capabilities.webCodecs) {
    notes.push('This browser does not expose WebCodecs. Use Chrome or Edge 94+ to export.');
  }
  if (!capabilities.offscreenCanvas) {
    notes.push('OffscreenCanvas is required for offline export.');
  }
  if (capabilities.offscreenCanvas && !capabilities.webgl2) {
    notes.push('WebGL2 is required for the compositor.');
  }
  if (capabilities.webCodecs && !capabilities.chosen) {
    notes.push(
      'No encoder accepted these dimensions and bitrate. Try a smaller size or a different format.',
    );
  }
  if (capabilities.chosen && capabilities.chosen.hardwareAcceleration !== 'prefer-hardware') {
    notes.push('Hardware encoding is unavailable; this export will use software encoding.');
  }
  if (capabilities.chosen?.container === 'webm') {
    notes.push('MP4 is unavailable; this export will be WebM (VP9/Opus).');
  }
  if (options.audio !== false && capabilities.chosen?.audioCodec === null) {
    notes.push('Audio was requested but no audio encoder is available.');
  }
  if (
    options.audio !== false &&
    !capabilities.chosen &&
    capabilities.candidates.some(
      (candidate) =>
        candidate.videoSupported && candidate.audioCodec !== null && !candidate.audioSupported,
    )
  ) {
    notes.push(
      'This resolution is encodable but the audio codec is not. Turn audio off to export.',
    );
  }
  return notes;
}

/**
 * Detect what the current browser can encode at a given size. The shell export
 * dialog calls this before offering a format; `exportProject` reuses the cached
 * result so it never double-probes.
 */
export async function detectExportCapabilities(
  options: CapabilityOptions = {},
): Promise<ExportCapabilities> {
  const width = Math.max(2, 2 * Math.floor((options.width ?? DEFAULT_WIDTH) / 2));
  const height = Math.max(2, 2 * Math.floor((options.height ?? DEFAULT_HEIGHT) / 2));
  const fps = Math.max(1, options.fps ?? DEFAULT_FPS);
  const format = options.format ?? 'auto';
  const audio = options.audio !== false;
  const key = JSON.stringify({
    width,
    height,
    fps,
    bitrate: options.bitrate ?? 'auto',
    format,
    quality: options.quality ?? 'high',
    hardware: options.hardwareAcceleration ?? 'auto',
    audio,
    audioBitrate: options.audioBitrate ?? 0,
    audioSampleRate: options.audioSampleRate ?? 48_000,
    audioChannels: options.audioChannels ?? 2,
  });
  const cached = capabilityCache.get(key);
  if (cached) return cached;

  const probe = (async (): Promise<ExportCapabilities> => {
    const webCodecs = typeof VideoEncoder !== 'undefined';
    const offscreenCanvas = typeof OffscreenCanvas !== 'undefined';
    let webgl2 = false;
    if (offscreenCanvas) {
      try {
        const canvas = new OffscreenCanvas(1, 1);
        const gl = canvas.getContext('webgl2');
        webgl2 = gl !== null;
        gl?.getExtension('WEBGL_lose_context')?.loseContext();
      } catch {
        webgl2 = false;
      }
    }

    if (!webCodecs || !offscreenCanvas) {
      const candidates = unavailableCandidates(format, audio);
      const base: Omit<ExportCapabilities, 'notes'> = {
        available: false,
        webCodecs,
        offscreenCanvas,
        webgl2,
        chosen: null,
        candidates,
      };
      return { ...base, notes: notesFor(base, options) };
    }

    const specs = planCodecCandidates(format, audio).filter((spec) =>
      supportsContainer(spec.container, spec.videoCodec, spec.audioCodec),
    );
    const candidates: ProbedCodecPlan[] = [];
    for (const spec of specs) {
      candidates.push(await probeCandidate(spec, options, width, height, fps));
    }
    const chosen = selectSupportedPlan(candidates);
    const base: Omit<ExportCapabilities, 'notes'> = {
      available: chosen !== null && webgl2,
      webCodecs,
      offscreenCanvas,
      webgl2,
      chosen,
      candidates,
    };
    return { ...base, notes: notesFor(base, options) };
  })();

  capabilityCache.set(key, probe);
  try {
    return await probe;
  } catch (error) {
    capabilityCache.delete(key);
    throw error;
  }
}

/** Clear cached probes (tests or after a GPU/driver change). */
export function resetCapabilityCache(): void {
  capabilityCache.clear();
}

export { resolveVideoBitrate };
