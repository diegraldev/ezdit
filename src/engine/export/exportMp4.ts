import {
  AudioBufferSource,
  BufferTarget,
  CanvasSource,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  Output,
  Quality,
  type VideoCodec,
} from 'mediabunny';

export interface Mp4ExportOptions {
  width: number;
  height: number;
  fps: number;
  duration: number;
  /** Draw the frame for this timestamp. Called once per output frame. */
  drawFrame: (time: number) => void;
  /** Optional pre-rendered mixdown from `renderMixdown`. */
  audio?: AudioBuffer | null;
  quality?: Quality;
  signal?: AbortSignal;
  onProgress?: (progress: number) => void;
}

export interface Mp4ExportResult {
  blob: Blob;
  codec: VideoCodec;
  frames: number;
  milliseconds: number;
}

const CODEC_PREFERENCE: VideoCodec[] = ['avc', 'hevc', 'vp9', 'av1'];

/**
 * Deterministic offline export: the same scene graph is drawn frame by frame into
 * a canvas, encoded by WebCodecs (hardware when available) and muxed to MP4.
 */
export async function exportToMp4(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  options: Mp4ExportOptions,
): Promise<Mp4ExportResult> {
  const started = performance.now();
  const quality = options.quality ?? new Quality('high');
  const codec = await getFirstEncodableVideoCodec(CODEC_PREFERENCE, {
    width: options.width,
    height: options.height,
    frameRate: options.fps,
    quality,
  });
  if (!codec) {
    throw new Error('This browser has no hardware video encoder for MP4 (H.264/HEVC/VP9/AV1).');
  }

  const output = new Output({
    format: new Mp4OutputFormat({ fastStart: 'in-memory' }),
    target: new BufferTarget(),
  });
  const videoSource = new CanvasSource(canvas, { codec, quality });
  output.addVideoTrack(videoSource, { frameRate: options.fps });

  let audioSource: AudioBufferSource | null = null;
  if (options.audio) {
    audioSource = new AudioBufferSource({ codec: 'aac', quality: new Quality('high') });
    output.addAudioTrack(audioSource);
  }

  await output.start();
  if (audioSource && options.audio) {
    await audioSource.add(options.audio);
    audioSource.close();
  }

  const frameDuration = 1 / options.fps;
  const frames = Math.max(1, Math.ceil(options.duration * options.fps));
  try {
    for (let index = 0; index < frames; index += 1) {
      if (options.signal?.aborted) throw new DOMException('Export cancelled', 'AbortError');
      options.drawFrame(index * frameDuration);
      await videoSource.add(index * frameDuration, frameDuration);
      options.onProgress?.((index + 1) / frames);
    }
    videoSource.close();
    await output.finalize();
  } catch (cause) {
    await output.cancel();
    throw cause;
  }

  const buffer = output.target.buffer;
  if (!buffer) throw new Error('The exporter produced no data.');

  return {
    blob: new Blob([buffer], { type: 'video/mp4' }),
    codec,
    frames,
    milliseconds: performance.now() - started,
  };
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
