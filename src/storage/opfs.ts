const MEDIA_DIRECTORY = 'media';

async function mediaRoot(): Promise<FileSystemDirectoryHandle | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.getDirectory) return null;
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(MEDIA_DIRECTORY, { create: true });
}

/** Large recordings live in OPFS; project JSON stays in IndexedDB. */
export async function saveMediaFile(id: string, blob: Blob): Promise<boolean> {
  const root = await mediaRoot();
  if (!root) return false;
  const handle = await root.getFileHandle(id, { create: true });
  const writable = await handle.createWritable();
  await writable.write(blob);
  await writable.close();
  return true;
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
