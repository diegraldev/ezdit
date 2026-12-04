import { createMediaWriter, type MediaWriter, putMediaAsset } from '@/storage/media';
import { createOpfsWriter } from '@/storage/opfs';
import { ChunkBacklog } from './chunkQueue';
import { RecorderError, storageErrorMessage } from './errors';

export interface SinkCloseResult {
  id: string;
  bytes: number;
  stored: 'opfs' | 'memory';
  /** Set when the bytes could not be persisted and live in an object URL instead. */
  url?: string;
}

export interface MediaSink {
  readonly id: string;
  /** Queues a chunk; never blocks the MediaRecorder callback. */
  write(chunk: Blob): void;
  close(): Promise<SinkCloseResult>;
  /** Discard everything written so far (cancel). */
  abort(): Promise<void>;
}

interface SinkMeta {
  name: string;
  mimeType: string;
  telemetryId?: string;
}

/**
 * Streams encoded chunks through the shared storage layer, so a long take never has to fit in
 * RAM and the finished file is registered in the media library. Writes are serialized because
 * MediaRecorder may fire several `dataavailable` events back to back.
 */
class StorageSink implements MediaSink {
  readonly id: string;
  private readonly writer: MediaWriter;
  private readonly onWarning: (message: string) => void;
  private readonly backlog = new ChunkBacklog();
  private queue: Promise<void> = Promise.resolve();
  private bytes = 0;
  private failed: unknown = null;
  private closed = false;

  constructor(id: string, writer: MediaWriter, onWarning: (message: string) => void) {
    this.id = id;
    this.writer = writer;
    this.onWarning = onWarning;
  }

  write(chunk: Blob): void {
    if (this.closed) return;
    const size = chunk.size;
    this.bytes += size;
    if (this.backlog.enqueue(size)) {
      this.onWarning(
        'Local storage is falling behind the recording. The take is still being captured; stop soon if this persists.',
      );
    }
    const writer = this.writer;
    this.queue = this.queue
      .then(async () => {
        try {
          await writer.write(chunk);
        } finally {
          this.backlog.settle(size);
        }
      })
      .catch((cause: unknown) => {
        if (this.failed === null) {
          this.failed = cause;
          this.onWarning(storageErrorMessage(cause));
        }
      });
  }

  async close(): Promise<SinkCloseResult> {
    this.closed = true;
    await this.queue.catch(() => undefined);
    this.backlog.reset();
    if (this.failed !== null) {
      await this.writer.abort().catch(() => undefined);
      throw new RecorderError('storage-failed', storageErrorMessage(this.failed), {
        cause: this.failed,
      });
    }
    const asset = await this.writer.close();
    return { id: asset.id, bytes: asset.size, stored: 'opfs' };
  }

  async abort(): Promise<void> {
    this.closed = true;
    await this.queue.catch(() => undefined);
    this.backlog.reset();
    await this.writer.abort();
  }
}

/** Used when OPFS is unavailable; the take still works but lives in memory until it is saved. */
class MemorySink implements MediaSink {
  readonly id: string;
  private readonly meta: SinkMeta;
  private chunks: Blob[] = [];
  private bytes = 0;
  private closed = false;

  constructor(id: string, meta: SinkMeta) {
    this.id = id;
    this.meta = meta;
  }

  write(chunk: Blob): void {
    if (this.closed) return;
    this.bytes += chunk.size;
    this.chunks.push(chunk);
  }

  async close(): Promise<SinkCloseResult> {
    this.closed = true;
    const chunks = this.chunks;
    this.chunks = [];
    const blob = new Blob(chunks, { type: this.meta.mimeType });
    try {
      const asset = await putMediaAsset(blob, {
        id: this.id,
        name: this.meta.name,
        mimeType: this.meta.mimeType,
        source: 'recording',
        ...(this.meta.telemetryId ? { telemetryId: this.meta.telemetryId } : {}),
      });
      return { id: asset.id, bytes: asset.size, stored: 'opfs' };
    } catch {
      return {
        id: this.id,
        bytes: this.bytes,
        stored: 'memory',
        url: URL.createObjectURL(blob),
      };
    }
  }

  async abort(): Promise<void> {
    this.closed = true;
    this.chunks = [];
  }
}

export async function createMediaSink(
  id: string,
  meta: SinkMeta,
  onWarning: (message: string) => void,
): Promise<MediaSink> {
  try {
    const writer = await createMediaWriter(id, {
      name: meta.name,
      mimeType: meta.mimeType,
      source: 'recording',
      ...(meta.telemetryId ? { telemetryId: meta.telemetryId } : {}),
    });
    return new StorageSink(id, writer, onWarning);
  } catch (cause) {
    onWarning(
      `${storageErrorMessage(cause)} This take is kept in memory and may not survive a reload.`,
    );
    return new MemorySink(id, meta);
  }
}

/** One-shot file write, used for the telemetry JSON next to the take. */
export async function writeMediaFile(
  id: string,
  blob: Blob,
  onWarning?: (message: string) => void,
): Promise<{ stored: 'opfs' | 'memory'; bytes: number }> {
  try {
    // Telemetry lives next to the take but is not a media-bin asset; the screen asset points at it.
    const writer = await createOpfsWriter(id);
    await writer.write(blob);
    await writer.close();
    return { stored: 'opfs', bytes: blob.size };
  } catch {
    onWarning?.('The telemetry file could not be saved to local storage.');
    return { stored: 'memory', bytes: blob.size };
  }
}
