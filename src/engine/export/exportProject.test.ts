import { describe, expect, it } from 'vitest';
import { createDemoProject } from '@/state/schema';
import { ExportError } from './errors';
import { exportProject } from './exportProject';
import type { ExportMedia } from './types';

const media: ExportMedia = {
  async getFrameLease() {
    throw new Error('No media engine in this smoke test.');
  },
};

describe('exportProject smoke test', () => {
  it('fails with a readable ExportError when WebCodecs is unavailable', async () => {
    if (typeof VideoEncoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined') return;
    const project = createDemoProject();
    await expect(exportProject(project, { media })).rejects.toMatchObject({
      name: 'ExportError',
      code: 'unsupported',
    });
  });

  it('rejects an empty range before touching the media engine', async () => {
    const project = createDemoProject();
    await expect(
      exportProject(project, { media, range: { start: 5, end: 5 } }),
    ).rejects.toBeInstanceOf(ExportError);
  });
});
