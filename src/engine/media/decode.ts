import {
  ALL_FORMATS,
  BlobSource,
  Input,
  type InputVideoTrack,
  type VideoSample,
  VideoSampleSink,
} from 'mediabunny';

export interface VideoSource {
  input: Input;
  track: InputVideoTrack;
  sink: VideoSampleSink;
  width: number;
  height: number;
  duration: number;
  codec: string | null;
}

/**
 * Lazily open a local file. Mediabunny reads byte ranges on demand, so importing a
 * 2 GB recording stays cheap until a frame is actually requested.
 */
export async function openVideoFile(file: File): Promise<VideoSource> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  if (!(await input.canRead())) {
    input.dispose();
    throw new Error('Unsupported media file.');
  }

  const track = await input.getPrimaryVideoTrack();
  if (!track) {
    input.dispose();
    throw new Error('This file has no video track.');
  }
  if (!(await track.canDecode())) {
    input.dispose();
    throw new Error('This browser cannot decode the video codec in this file.');
  }

  return {
    input,
    track,
    sink: new VideoSampleSink(track),
    width: await track.getDisplayWidth(),
    height: await track.getDisplayHeight(),
    duration: await track.computeDuration(),
    codec: await track.getCodec(),
  };
}

/** Decode the frame displayed at `time` (seconds), or null when seeking fails. */
export async function sampleFrameAt(
  source: VideoSource,
  time: number,
): Promise<VideoSample | null> {
  return source.sink.getSample(time);
}

export function closeVideoSource(source: VideoSource | null): void {
  source?.input.dispose();
}

/** Extract a still for the media bin without keeping the input around. */
export async function extractThumbnail(file: File, time = 0.5): Promise<Blob | null> {
  const source = await openVideoFile(file);
  try {
    const sample = await sampleFrameAt(source, Math.min(time, source.duration));
    if (!sample) return null;
    const canvas = document.createElement('canvas');
    const ratio = source.width / source.height;
    canvas.width = 320;
    canvas.height = Math.round(320 / ratio);
    const context = canvas.getContext('2d');
    if (!context) return null;
    sample.draw(context, 0, 0, canvas.width, canvas.height);
    sample.close();
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.8));
  } finally {
    source.input.dispose();
  }
}
