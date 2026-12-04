import { describe, expect, it } from 'vitest';
import type { FrameLease } from '@/engine/media/types';
import type { Clip, Project, Track, Transform } from '@/state/schema';
import { collectFrameRequests, createExportFrameSource, frameRequestKey } from './frames';
import type { ExportMedia } from './types';

const transform: Transform = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scale: 1,
  rotation: 0,
  opacity: 1,
  radius: 0,
};

function makeClip(id: string, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    name: id,
    kind: 'screen',
    start: 0,
    duration: 2,
    sourceIn: 0,
    mediaId: `asset-${id}`,
    transform,
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: false, motionBlur: 0 },
    ...overrides,
  };
}

function makeTrack(
  id: string,
  kind: Track['kind'],
  clips: Clip[],
  overrides: Partial<Track> = {},
): Track {
  return { id, kind, name: id, muted: false, locked: false, clips, ...overrides };
}

function makeProject(tracks: Track[], background: Project['background']): Project {
  return {
    version: 1,
    id: 'project',
    name: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas: { width: 1920, height: 1080, fps: 60 },
    background,
    tracks,
    captions: [],
  };
}

const gradient: Project['background'] = {
  type: 'gradient',
  from: '#000000',
  to: '#111111',
  angle: 0,
  blur: 0,
};

function fakeLease(
  assetId: string,
  timestamp: number,
  onRelease: () => void = () => {},
): FrameLease {
  return {
    assetId,
    image: { width: 1920, height: 1080 } as unknown as VideoFrame,
    timestamp,
    duration: 1 / 60,
    width: 1920,
    height: 1080,
    exact: true,
    release: onRelease,
  };
}

function mediaReturning(lease: FrameLease): ExportMedia {
  return {
    getFrameLease: async () => lease,
  };
}

describe('frameRequestKey', () => {
  it('rounds to microseconds so scene and prefetch agree', () => {
    expect(frameRequestKey('a', 1.0000004)).toBe(frameRequestKey('a', 1.00000049));
    expect(frameRequestKey('a', 1.0000004)).not.toBe(frameRequestKey('a', 1.0000006));
  });
});

describe('collectFrameRequests', () => {
  it('collects the active video clip and its media source time', () => {
    const project = makeProject(
      [makeTrack('video', 'video', [makeClip('screen', { start: 2, duration: 4, sourceIn: 5 })])],
      gradient,
    );
    const requests = collectFrameRequests(project, 3);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.assetId).toBe('asset-screen');
    expect(requests[0]?.sourceTime).toBe(6);
  });

  it('includes both sides of a crossfade window', () => {
    const project = makeProject(
      [
        makeTrack('video', 'video', [
          makeClip('first', { start: 2, duration: 4, sourceIn: 5 }),
          makeClip('second', { start: 5.5, duration: 2, crossfade: 0.5 }),
        ]),
      ],
      gradient,
    );
    const requests = collectFrameRequests(project, 5.8);
    expect(requests.map((request) => request.assetId).sort()).toEqual([
      'asset-first',
      'asset-second',
    ]);
    const first = requests.find((request) => request.assetId === 'asset-first');
    expect(first?.sourceTime).toBeCloseTo(8.8, 6);
  });

  it('skips muted tracks, audio clips and procedural clips', () => {
    const project = makeProject(
      [
        makeTrack('muted', 'video', [makeClip('hidden')], { muted: true }),
        makeTrack('video', 'video', [
          makeClip('procedural', { mediaId: undefined }),
          makeClip('audio-clip', { kind: 'audio' }),
        ]),
      ],
      gradient,
    );
    expect(collectFrameRequests(project, 1)).toEqual([]);
  });

  it('includes image and video backgrounds', () => {
    const image = makeProject([], { ...gradient, type: 'image', assetId: 'asset-bg' });
    expect(collectFrameRequests(image, 2).map((request) => request.assetId)).toEqual(['asset-bg']);
    const video = makeProject([], {
      ...gradient,
      type: 'video',
      assetId: 'asset-bg',
      duration: 2,
    });
    const request = collectFrameRequests(video, 5)[0];
    expect(request?.sourceTime).toBe(1);
  });

  it('falls back to a legacy background URL', () => {
    const project = makeProject([], {
      ...gradient,
      type: 'image',
      assetId: undefined,
      url: 'blob:demo-background',
    });
    expect(collectFrameRequests(project, 2)[0]?.assetId).toBe('blob:demo-background');
  });

  it('deduplicates the same asset at the same source time', () => {
    const project = makeProject(
      [
        makeTrack('video', 'video', [
          makeClip('one', { mediaId: 'shared' }),
          makeClip('two', { mediaId: 'shared' }),
        ]),
      ],
      gradient,
    );
    expect(collectFrameRequests(project, 1)).toHaveLength(1);
  });
});

describe('createExportFrameSource', () => {
  it('waits for the requested decode and serves the pinned frame', async () => {
    let released = 0;
    const lease = fakeLease('asset-screen', 2.5, () => (released += 1));
    const source = createExportFrameSource(mediaReturning(lease));
    const requests = [{ assetId: 'asset-screen', sourceTime: 2.5, key: 'asset-screen@2.5' }];
    const missing = await source.prime(requests);
    expect(missing).toBe(0);
    expect(source.source.getFrame('asset-screen', 2.5)).toBe(lease.image);
    expect(source.source.frameKey?.('asset-screen', 2.5)).toBe(1);
    source.dispose();
    expect(released).toBe(1);
  });

  it('reports decode failures and counts missing assets', async () => {
    const messages: string[] = [];
    const source = createExportFrameSource(
      {
        getFrameLease: async () => {
          throw new Error('bad codec');
        },
      },
      { onError: (message) => messages.push(message) },
    );
    const missing = await source.prime([
      { assetId: 'asset-broken', sourceTime: 1, key: 'asset-broken@1' },
    ]);
    expect(missing).toBe(1);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('asset-broken');
    source.dispose();
  });

  it('is a no-op for frames without media', async () => {
    const source = createExportFrameSource(mediaReturning(fakeLease('unused', 0)));
    expect(await source.prime([])).toBe(0);
    source.dispose();
  });
});
