import { BufferTarget, StreamTarget, type Target } from 'mediabunny';
import type { ExportContainer, ExportResult, ExportTarget } from './types';

/** A file-like writer that accepts positioned chunks. */
export interface PositionedWriter {
  write(position: number, data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface ExportSinkOutput {
  blob: Blob | null;
  file: File | null;
  size: number;
}

export interface ExportSink {
  readonly kind: 'memory' | 'file' | 'opfs';
  readonly target: Target;
  readonly filename: string;
  readonly bytes: number;
  finish(mimeType: string): Promise<ExportSinkOutput>;
  abort(): Promise<void>;
  cleanup(): Promise<void>;
}

const STREAM_CHUNK_SIZE = 8 * 1024 * 1024;

/** In-memory sink. Simple and dependency-free, but the whole file must fit in RAM. */
export function createMemorySink(filename: string): ExportSink {
  const target = new BufferTarget();
  let bytes = 0;
  target.on('write', ({ end }) => {
    bytes = Math.max(bytes, end);
  });
  return {
    kind: 'memory',
    target,
    filename,
    get bytes() {
      return bytes;
    },
    async finish(mimeType) {
      const buffer = target.buffer;
      if (!buffer) throw new Error('The encoder produced no data.');
      return {
        blob: new Blob([buffer], { type: mimeType }),
        file: null,
        size: buffer.byteLength,
      };
    },
    async abort() {
      target.buffer = null;
    },
    async cleanup() {
      target.buffer = null;
    },
  };
}

interface StreamingSinkOptions {
  filename: string;
  kind?: 'file' | 'opfs';
  cleanup?: () => Promise<void>;
}

/**
 * Wrap a positioned writer in a mediabunny `StreamTarget`. Encoded chunks are
 * flushed in 8 MiB blocks, so encoder memory stays bounded even for a 4K take.
 */
export function createStreamingSink(
  writer: PositionedWriter,
  output: () => Promise<File | null>,
  options: StreamingSinkOptions,
): ExportSink {
  let bytes = 0;
  let closed = false;
  let cleaned = false;
  const target = new StreamTarget(
    new WritableStream({
      async write(chunk) {
        bytes = Math.max(bytes, chunk.position + chunk.data.byteLength);
        await writer.write(chunk.position, chunk.data);
      },
      async close() {
        await writer.close();
      },
      async abort() {
        await writer.abort();
      },
    }),
    { chunked: true, chunkSize: STREAM_CHUNK_SIZE },
  );

  const cleanup = async (): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    await options.cleanup?.();
  };

  return {
    kind: options.kind ?? 'file',
    target,
    filename: options.filename,
    get bytes() {
      return bytes;
    },
    async finish() {
      if (!closed) {
        closed = true;
        await writer.close();
      }
      const file = await output();
      return { blob: null, file, size: file?.size ?? bytes };
    },
    async abort() {
      try {
        if (!closed) {
          closed = true;
          await writer.abort();
        }
      } finally {
        await cleanup();
      }
    },
    cleanup,
  };
}

/** Stream to a `FileSystemFileHandle` (OPFS or a file chosen by the user). */
export async function createFileSink(
  handle: FileSystemFileHandle,
  filename: string,
  options: { deleteOnCleanup?: boolean; remove?: () => Promise<void> } = {},
): Promise<ExportSink> {
  const writable = await handle.createWritable();
  let closed = false;
  const writer: PositionedWriter = {
    async write(position, data) {
      if (closed) throw new Error('The export file is already closed.');
      await writable.write({ type: 'write', position, data });
    },
    async close() {
      if (closed) return;
      closed = true;
      await writable.close();
    },
    async abort() {
      if (closed) return;
      closed = true;
      await writable.abort().catch(() => undefined);
    },
  };

  const sink = createStreamingSink(writer, () => handle.getFile(), {
    filename,
    kind: options.deleteOnCleanup ? 'opfs' : 'file',
    cleanup: async () => {
      if (!options.deleteOnCleanup) return;
      if (options.remove) await options.remove();
    },
  });
  return sink;
}

/** Keep scratch names inside one directory and free of control characters. */
export function sanitizeSinkFilename(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? 'export.mp4';
  const cleaned = Array.from(base)
    .map((character) => (character.charCodeAt(0) < 32 ? ' ' : character))
    .join('')
    .trim()
    .replace(/^\.+/, '');
  return cleaned || 'export.mp4';
}

/** True when OPFS is available for scratch export files. */
export async function opfsExportsAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return false;
  try {
    await navigator.storage.getDirectory();
    return true;
  } catch {
    return false;
  }
}

async function createOpfsSink(filename: string, keepFile: boolean): Promise<ExportSink> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) {
    throw new Error('OPFS is not available.');
  }
  const root = await navigator.storage.getDirectory();
  const directory = await root.getDirectoryHandle('exports', { create: true });
  const handle = await directory.getFileHandle(filename, { create: true });
  return createFileSink(handle, filename, {
    deleteOnCleanup: !keepFile,
    remove: () => directory.removeEntry(filename).catch(() => undefined),
  });
}

/**
 * Pick a sink: explicit memory/file/OPFS when asked, otherwise OPFS scratch
 * storage and finally an in-memory blob. `exportProject` calls this once and
 * reports the actual target in its progress and result.
 */
export async function createExportSink(
  target: ExportTarget | undefined,
  filename: string,
): Promise<ExportSink> {
  const choice = target ?? { type: 'auto' };
  filename = sanitizeSinkFilename(filename);
  if (choice.type === 'memory') return createMemorySink(filename);
  if (choice.type === 'file') return createFileSink(choice.handle, filename);
  if (choice.type === 'opfs') {
    return createOpfsSink(
      sanitizeSinkFilename(choice.filename ?? filename),
      choice.keepFile ?? false,
    );
  }
  if (await opfsExportsAvailable()) {
    try {
      return await createOpfsSink(filename, false);
    } catch {
      // Quota or a locked OPFS directory: fall back to memory rather than fail.
    }
  }
  return createMemorySink(filename);
}

/** The bytes behind a result, whichever sink produced them. */
export function exportOutputBlob(result: ExportResult): Blob {
  const blob = result.blob ?? result.file;
  if (!blob) throw new Error('The export produced no file.');
  return blob;
}

/** Trigger a browser download for a finished export. */
export function downloadExport(result: ExportResult, filename = result.filename): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(exportOutputBlob(result));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function containerFromFilename(filename: string): ExportContainer {
  return filename.endsWith('.webm') ? 'webm' : 'mp4';
}
