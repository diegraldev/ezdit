import { ALL_FORMATS, AudioBufferSink, BlobSource, CanvasSink, Input } from 'mediabunny';
import { MediaError } from '../errors';
import { SerialQueue } from '../serialQueue';
import { PeakAccumulator } from '../waveformMath';
import type {
  FilmstripWorkerResult,
  FilmstripWorkerSpec,
  MediaWorkerRequest,
  MediaWorkerResponse,
  PeaksWorkerResult,
  PeaksWorkerSpec,
} from './protocol';

interface WorkerScope {
  onmessage: ((event: MessageEvent<MediaWorkerRequest>) => void) | null;
  postMessage(message: MediaWorkerResponse, transfer?: Transferable[]): void;
}

const scope = self as unknown as WorkerScope;
const queue = new SerialQueue();

async function canvasToBlob(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  quality: number,
): Promise<Blob> {
  if ('convertToBlob' in canvas) {
    return canvas.convertToBlob({ type: 'image/webp', quality });
  }
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode a thumbnail.'));
      },
      'image/webp',
      quality,
    );
  });
}

function drawCover(
  context: OffscreenCanvasRenderingContext2D,
  source: CanvasImageSource,
  sourceWidth: number,
  sourceHeight: number,
  width: number,
  height: number,
): void {
  const scale = Math.max(width / sourceWidth, height / sourceHeight);
  const drawWidth = sourceWidth * scale;
  const drawHeight = sourceHeight * scale;
  context.drawImage(
    source,
    (width - drawWidth) / 2,
    (height - drawHeight) / 2,
    drawWidth,
    drawHeight,
  );
}

async function filmstripFromImage(
  file: File,
  spec: FilmstripWorkerSpec,
): Promise<FilmstripWorkerResult> {
  const bitmap = await createImageBitmap(file);
  try {
    const width = spec.width;
    const height = spec.height ?? Math.max(1, Math.round((width * bitmap.height) / bitmap.width));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not create a thumbnail canvas.');
    context.fillStyle = '#000';
    context.fillRect(0, 0, width, height);
    drawCover(context, bitmap, bitmap.width, bitmap.height, width, height);
    const blob = await canvasToBlob(canvas, spec.quality);
    return { width, height, frames: [{ time: 0, buffer: await blob.arrayBuffer() }] };
  } finally {
    bitmap.close();
  }
}

async function filmstripFromVideo(
  file: File,
  spec: FilmstripWorkerSpec,
): Promise<FilmstripWorkerResult> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new Error('The video can no longer be read.');
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('The file has no video track.');
    if (!(await track.canDecode())) throw new Error('The video codec is not decodable.');

    const [sourceWidth, sourceHeight] = await Promise.all([
      track.getDisplayWidth(),
      track.getDisplayHeight(),
    ]);
    const width = spec.width;
    const height =
      spec.height ?? Math.max(1, Math.round((width * sourceHeight) / Math.max(1, sourceWidth)));
    const sink = new CanvasSink(track, {
      width,
      height,
      fit: 'cover',
      poolSize: 2,
      alpha: false,
    });

    const frames: FilmstripWorkerResult['frames'] = [];
    let index = 0;
    for await (const wrapped of sink.canvasesAtTimestamps(spec.times)) {
      const time = spec.times[index] ?? 0;
      index += 1;
      if (!wrapped) continue;
      const blob = await canvasToBlob(wrapped.canvas, spec.quality);
      frames.push({ time, buffer: await blob.arrayBuffer() });
    }

    return { width, height, frames };
  } finally {
    input.dispose();
  }
}

async function computePeaks(file: File, spec: PeaksWorkerSpec): Promise<PeaksWorkerResult> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    if (!(await input.canRead())) throw new Error('The audio can no longer be read.');
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('The file has no audio track.');
    if (!(await track.canDecode())) throw new Error('The audio codec is not decodable.');

    const [sampleRate, channels, duration] = await Promise.all([
      track.getSampleRate(),
      track.getNumberOfChannels(),
      input.computeDuration(),
    ]);

    const start = Math.min(Math.max(0, spec.start), duration);
    const end = Math.min(Math.max(start, spec.end), duration);
    const buckets = Math.max(1, Math.floor(spec.buckets));
    const accumulator = new PeakAccumulator({ start, end, sampleRate, buckets });
    const sink = new AudioBufferSink(track);

    for await (const wrapped of sink.buffers(start, end)) {
      const planes: Float32Array[] = [];
      for (let channel = 0; channel < wrapped.buffer.numberOfChannels; channel += 1) {
        planes.push(wrapped.buffer.getChannelData(channel));
      }
      accumulator.pushChannels(planes, wrapped.timestamp);
    }

    const peaks = accumulator.finish();
    return {
      sampleRate,
      channels,
      duration: end - start,
      start,
      buckets,
      peaks: peaks.buffer as ArrayBuffer,
    };
  } finally {
    input.dispose();
  }
}

async function handle(request: MediaWorkerRequest): Promise<void> {
  if (request.type === 'filmstrip') {
    const result =
      request.spec.kind === 'image'
        ? await filmstripFromImage(request.file, request.spec)
        : await filmstripFromVideo(request.file, request.spec);
    const transfer = result.frames.map((frame) => frame.buffer);
    scope.postMessage({ type: 'filmstrip', id: request.id, ...result }, transfer);
    return;
  }

  const result = await computePeaks(request.file, request.spec);
  scope.postMessage({ type: 'peaks', id: request.id, ...result }, [result.peaks]);
}

scope.onmessage = (event) => {
  const request = event.data;
  // One decode at a time: filmstrips and peaks both saturate a core, and a single
  // worker is shared by every asset in the project.
  void queue
    .run(() => handle(request))
    .catch((error: unknown) => {
      const mediaError = error instanceof MediaError ? error : null;
      scope.postMessage({
        type: 'error',
        id: request.id,
        message:
          mediaError?.message ?? (error instanceof Error ? error.message : 'Media worker failed.'),
        code: mediaError?.code,
      });
    });
};
