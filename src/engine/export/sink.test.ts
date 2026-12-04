import { describe, expect, it, vi } from 'vitest';
import {
  containerFromFilename,
  createMemorySink,
  createStreamingSink,
  type PositionedWriter,
  sanitizeSinkFilename,
} from './sink';

function fakeWriter() {
  const writes: Array<[number, number]> = [];
  const writer: PositionedWriter = {
    async write(position, data) {
      writes.push([position, data.byteLength]);
    },
    close: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
  };
  return { writer, writes };
}

describe('sanitizeSinkFilename', () => {
  it('keeps the basename and removes control characters', () => {
    expect(sanitizeSinkFilename('exports/demo.mp4')).toBe('demo.mp4');
    expect(sanitizeSinkFilename('..\\demo.webm')).toBe('demo.webm');
    expect(sanitizeSinkFilename('bad\u0000name.mp4')).toBe('bad name.mp4');
    expect(sanitizeSinkFilename('...')).toBe('export.mp4');
  });
});

describe('createMemorySink', () => {
  it('reports its kind and starts empty', async () => {
    const sink = createMemorySink('demo.mp4');
    expect(sink.kind).toBe('memory');
    expect(sink.filename).toBe('demo.mp4');
    expect(sink.bytes).toBe(0);
    await sink.abort();
    await sink.cleanup();
  });
});

describe('createStreamingSink', () => {
  it('closes the writer and returns the output file', async () => {
    const { writer } = fakeWriter();
    const file = new File(['encoded'], 'demo.mp4', { type: 'video/mp4' });
    const sink = createStreamingSink(writer, async () => file, { filename: 'demo.mp4' });
    const output = await sink.finish('video/mp4');
    expect(writer.close).toHaveBeenCalledTimes(1);
    expect(output.file).toBe(file);
    expect(output.size).toBe(file.size);
    await sink.cleanup();
  });

  it('aborts the writer and runs cleanup once', async () => {
    const { writer } = fakeWriter();
    const cleanup = vi.fn(async () => undefined);
    const sink = createStreamingSink(writer, async () => null, {
      filename: 'demo.mp4',
      cleanup,
    });
    await sink.abort();
    await sink.abort();
    expect(writer.abort).toHaveBeenCalledTimes(1);
    expect(cleanup).toHaveBeenCalledTimes(1);
  });
});

describe('containerFromFilename', () => {
  it('detects the fallback container', () => {
    expect(containerFromFilename('demo.webm')).toBe('webm');
    expect(containerFromFilename('demo.mp4')).toBe('mp4');
  });
});
