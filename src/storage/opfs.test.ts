import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageError } from './errors';
import { createOpfsWriter, opfsAvailable, readMediaFile, saveMediaFile } from './opfs';

interface FakeFile {
  chunks: BlobPart[];
  type: string;
}

class FakeDirectory {
  readonly files = new Map<string, FakeFile>();
  failWrites = false;

  async getDirectoryHandle(): Promise<FakeDirectory> {
    return this;
  }

  async getFileHandle(name: string, options?: { create?: boolean }) {
    let file = this.files.get(name);
    if (!file) {
      if (!options?.create) throw new DOMException('missing', 'NotFoundError');
      file = { chunks: [], type: 'video/webm' };
      this.files.set(name, file);
    }
    const target = file;
    const fail = () => {
      if (this.failWrites) throw new DOMException('quota', 'QuotaExceededError');
    };
    return {
      createWritable: async () => ({
        write: async (chunk: FileSystemWriteChunkType) => {
          fail();
          target.chunks.push(chunk as BlobPart);
        },
        close: async () => {
          fail();
        },
        abort: async () => undefined,
      }),
      getFile: async () => new File(target.chunks, name, { type: target.type }),
    };
  }

  async removeEntry(name: string): Promise<void> {
    if (!this.files.delete(name)) throw new DOMException('missing', 'NotFoundError');
  }
}

function installOpfs(): FakeDirectory {
  const directory = new FakeDirectory();
  vi.stubGlobal('navigator', {
    storage: {
      getDirectory: async () => directory as unknown as FileSystemDirectoryHandle,
    },
  });
  return directory;
}

describe('OPFS media storage', () => {
  let directory: FakeDirectory;

  beforeEach(() => {
    directory = installOpfs();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports availability when OPFS is present', async () => {
    await expect(opfsAvailable()).resolves.toBe(true);
  });

  it('streams chunks into one file and closes it', async () => {
    const writer = await createOpfsWriter('asset-1');
    await writer.write(new Uint8Array([1, 2, 3]));
    await writer.write(new Blob(['hello']));
    await writer.close();

    expect(directory.files.get('asset-1')?.chunks).toHaveLength(2);
    const file = await readMediaFile('asset-1');
    expect(file?.size).toBe(8);
  });

  it('removes the partial file when a chunk is rejected', async () => {
    directory.failWrites = true;
    const writer = await createOpfsWriter('asset-quota');

    await expect(writer.write(new Uint8Array([1]))).rejects.toMatchObject({
      userMessage: expect.stringMatching(/not enough space/i),
    });
    expect(directory.files.has('asset-quota')).toBe(false);
  });

  it('removes the partial file on abort', async () => {
    const writer = await createOpfsWriter('asset-abort');
    await writer.write(new Uint8Array([1]));
    await writer.abort();
    expect(directory.files.has('asset-abort')).toBe(false);
  });

  it('surfaces quota failures from a single-shot save', async () => {
    directory.failWrites = true;
    await expect(saveMediaFile('asset-save', new Blob(['x']))).rejects.toBeInstanceOf(StorageError);
    expect(directory.files.has('asset-save')).toBe(false);
  });
});
