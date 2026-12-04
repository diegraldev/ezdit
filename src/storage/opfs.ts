import { toStorageError } from './errors';
import type { MediaChunk } from './mediaTypes';

const MEDIA_DIRECTORY = 'media';

async function mediaRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle(MEDIA_DIRECTORY, { create: true });
  } catch {
    return null;
  }
}

async function requireMediaRoot(): Promise<FileSystemDirectoryHandle> {
  const root = await mediaRoot();
  if (!root) {
    throw toStorageError(
      new DOMException('OPFS unavailable', 'NotSupportedError'),
      'This browser does not support local media storage. Use Chrome, Edge or Firefox.',
    );
  }
  return root;
}

/** Large recordings live in OPFS; project JSON stays in IndexedDB. */
export async function saveMediaFile(id: string, blob: Blob): Promise<boolean> {
  const root = await mediaRoot();
  if (!root) return false;

  const handle = await root.getFileHandle(id, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(blob);
    await writable.close();
    return true;
  } catch (error) {
    await writable.abort().catch(() => undefined);
    await root.removeEntry(id).catch(() => undefined);
    throw toStorageError(error, 'Could not save this media file to local storage.');
  }
}

export async function readMediaFile(id: string): Promise<File | null> {
  const root = await mediaRoot();
  if (!root) return null;
  try {
    const handle = await root.getFileHandle(id);
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function deleteMediaFile(id: string): Promise<void> {
  const root = await mediaRoot();
  await root?.removeEntry(id).catch(() => undefined);
}

export async function listMediaFiles(): Promise<string[]> {
  const root = await mediaRoot();
  if (!root) return [];
  const names: string[] = [];
  for await (const [name, handle] of root.entries()) {
    if (handle.kind === 'file') names.push(name);
  }
  return names;
}

export async function opfsAvailable(): Promise<boolean> {
  try {
    return (await mediaRoot()) !== null;
  } catch {
    return false;
  }
}

/** Append-only handle used while a recording is still arriving from MediaRecorder. */
export interface OpfsWriter {
  readonly id: string;
  write(chunk: MediaChunk): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

/**
 * Stream chunks into OPFS without buffering the whole recording in memory. Each `write` appends
 * at the current cursor; `abort` removes the partial file so a failed take leaves no debris.
 */
export async function createOpfsWriter(id: string): Promise<OpfsWriter> {
  const root = await requireMediaRoot();
  let handle: FileSystemFileHandle;
  try {
    handle = await root.getFileHandle(id, { create: true });
    const writable = await handle.createWritable();
    let settled = false;

    const fail = async (error: unknown): Promise<never> => {
      await writable.abort().catch(() => undefined);
      await root.removeEntry(id).catch(() => undefined);
      settled = true;
      throw toStorageError(error, 'Could not write the recording to local storage.');
    };

    return {
      id,
      async write(chunk) {
        if (settled) throw new Error('This media writer is already closed.');
        try {
          await writable.write(chunk as unknown as FileSystemWriteChunkType);
        } catch (error) {
          await fail(error);
        }
      },
      async close() {
        if (settled) return;
        settled = true;
        try {
          await writable.close();
        } catch (error) {
          await root.removeEntry(id).catch(() => undefined);
          throw toStorageError(error, 'Could not finish saving the recording.');
        }
      },
      async abort() {
        if (settled) return;
        settled = true;
        await writable.abort().catch(() => undefined);
        await root.removeEntry(id).catch(() => undefined);
      },
    };
  } catch (error) {
    await root.removeEntry(id).catch(() => undefined);
    throw toStorageError(error);
  }
}
