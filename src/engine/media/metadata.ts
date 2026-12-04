import { ALL_FORMATS, BlobSource, Input } from 'mediabunny';
import { MediaError, wrapMediaError } from './errors';
import { extensionOf, guessMediaKind, normalizeRotation } from './mediaKind';
import type { MediaKind, MediaMetadata } from './types';

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  wav: 'audio/wav',
  flac: 'audio/flac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  avif: 'image/avif',
  gif: 'image/gif',
  bmp: 'image/bmp',
};

function mimeTypeFor(file: File): string {
  return file.type || MIME_BY_EXTENSION[extensionOf(file.name)] || 'application/octet-stream';
}

function baseMetadata(file: File, kind: MediaKind): MediaMetadata {
  return {
    kind,
    duration: 0,
    width: 0,
    height: 0,
    fps: null,
    videoCodec: null,
    audioCodec: null,
    hasVideo: false,
    hasAudio: false,
    rotation: 0,
    sampleRate: null,
    channels: null,
    bitrate: null,
    fileSize: file.size,
    mimeType: mimeTypeFor(file),
  };
}

function finiteOrNull(value: number): number | null {
  return Number.isFinite(value) ? value : null;
}

async function probeImage(file: File): Promise<MediaMetadata> {
  if (typeof createImageBitmap !== 'function') {
    throw new MediaError('unsupported', 'This browser cannot decode image files.');
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch (error) {
    throw wrapMediaError(error, 'unsupported', `"${file.name}" is not a readable image.`);
  }

  try {
    return {
      ...baseMetadata(file, 'image'),
      width: bitmap.width,
      height: bitmap.height,
    };
  } finally {
    bitmap.close();
  }
}

async function probeAudioVideo(file: File): Promise<MediaMetadata> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) {
      throw new MediaError(
        'unsupported',
        `"${file.name}" is not a media format this browser can read.`,
      );
    }

    const [video, audio] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
    if (!video && !audio) {
      throw new MediaError('unsupported', `"${file.name}" contains no video or audio track.`);
    }
    if (video && !(await video.canDecode())) {
      throw new MediaError(
        'unsupported-codec',
        `This browser cannot decode the video codec in "${file.name}".`,
      );
    }
    if (audio && !(await audio.canDecode())) {
      throw new MediaError(
        'unsupported-codec',
        `This browser cannot decode the audio codec in "${file.name}".`,
      );
    }

    const metadata = baseMetadata(file, video ? 'video' : 'audio');
    metadata.hasVideo = video !== null;
    metadata.hasAudio = audio !== null;
    metadata.duration = await input.computeDuration();
    metadata.mimeType = await input.getMimeType();

    if (video) {
      const [width, height, rotation, codec, metrics, stats] = await Promise.all([
        video.getDisplayWidth(),
        video.getDisplayHeight(),
        video.getRotation(),
        video.getCodec(),
        video.computeFrameRateMetrics({ targetPacketCount: 96 }).catch(() => null),
        video.computePacketStats(64).catch(() => null),
      ]);
      metadata.width = width;
      metadata.height = height;
      metadata.rotation = normalizeRotation(rotation);
      metadata.videoCodec = codec;
      metadata.fps = metrics ? finiteOrNull(metrics.bestGuessFrameRate) : null;
      metadata.bitrate = stats ? finiteOrNull(stats.averageBitrate) : null;
    }

    if (audio) {
      const [codec, sampleRate, channels, stats] = await Promise.all([
        audio.getCodec(),
        audio.getSampleRate(),
        audio.getNumberOfChannels(),
        audio.computePacketStats(64).catch(() => null),
      ]);
      metadata.audioCodec = codec;
      metadata.sampleRate = sampleRate;
      metadata.channels = channels;
      metadata.bitrate ??= stats ? finiteOrNull(stats.averageBitrate) : null;
    }

    if (!Number.isFinite(metadata.duration) || metadata.duration < 0) {
      throw new MediaError('unsupported', `Could not determine the duration of "${file.name}".`);
    }
    return metadata;
  } catch (error) {
    throw wrapMediaError(error, 'unsupported', `Could not read "${file.name}".`);
  } finally {
    input.dispose();
  }
}

/**
 * Inspect a local file without keeping it open. Reads only container metadata and
 * a small sample of packets (frame-rate estimation), never the whole video.
 */
export async function probeMediaFile(file: File): Promise<MediaMetadata> {
  const kind = guessMediaKind(file);
  if (kind === 'image') return probeImage(file);
  if (kind === null) {
    throw new MediaError(
      'unsupported',
      `"${file.name}" is not a supported video, audio or image file.`,
    );
  }
  return probeAudioVideo(file);
}
