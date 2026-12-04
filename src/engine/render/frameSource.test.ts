import { describe, expect, it } from 'vitest';
import {
  createCompositeFrameSource,
  createFrameSource,
  createLeasedFrameSource,
} from './frameSource';
import type { FrameLeaseLike, FrameLeaseProvider } from './types';

function fakeImage(label: string): ImageBitmap {
  return { width: 16, height: 9, label } as unknown as ImageBitmap;
}

interface FakeLease extends FrameLeaseLike {
  released: boolean;
}

function lease(timestamp: number, duration: number, image: ImageBitmap): FakeLease {
  const value: FakeLease = {
    image,
    timestamp,
    duration,
    released: false,
    release() {
      value.released = true;
    },
  };
  return value;
}

function providerFor(
  times: number[],
  make: (time: number) => FrameLeaseLike,
): FrameLeaseProvider & { times: number[] } {
  return {
    times,
    getFrameLease(_assetId, time) {
      times.push(time);
      return Promise.resolve(make(time));
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

describe('createLeasedFrameSource', () => {
  it('returns null until the first lease resolves, then the decoded image', async () => {
    const image = fakeImage('first');
    const provider = providerFor([], (time) => lease(time, 1 / 30, image));
    const source = createLeasedFrameSource(() => provider);

    expect(source.getFrame('asset', 0)).toBeNull();
    await flush();

    expect(source.getFrame('asset', 0)).toBe(image);
    expect(source.frameKey('asset', 0)).toBe(1);
    source.dispose();
  });

  it('requests one frame per presentation interval, not per rAF tick', async () => {
    const provider = providerFor([], (time) => lease(time, 1 / 30, fakeImage(String(time))));
    const source = createLeasedFrameSource(() => provider);

    source.getFrame('asset', 0);
    await flush();
    source.getFrame('asset', 0.01);
    source.getFrame('asset', 0.02);
    await flush();
    expect(provider.times).toEqual([0]);

    source.getFrame('asset', 0.05);
    await flush();
    expect(provider.times).toEqual([0, 0.05]);
    source.dispose();
  });

  it('releases the previous lease when a new frame lands', async () => {
    const releases: number[] = [];
    const provider = providerFor([], (time) => {
      const value = lease(time, 1 / 30, fakeImage(String(time)));
      const release = value.release.bind(value);
      value.release = () => {
        releases.push(value.timestamp);
        release();
      };
      return value;
    });
    const source = createLeasedFrameSource(() => provider);

    source.getFrame('asset', 0);
    await flush();
    source.getFrame('asset', 0.05);
    await flush();
    expect(releases).toEqual([0]);
    source.dispose();
    expect(releases).toEqual([0, 0.05]);
  });

  it('keeps the last frame on a decode error and retries after the playhead moves', async () => {
    const errors: string[] = [];
    const image = fakeImage('good');
    let fail = false;
    const provider: FrameLeaseProvider = {
      getFrameLease: (_assetId, time) =>
        fail
          ? Promise.reject(new Error('decode failed'))
          : Promise.resolve(lease(time, 1 / 30, image)),
    };
    const source = createLeasedFrameSource(() => provider, {
      onError: (error, assetId) => errors.push(`${assetId}:${(error as Error).message}`),
    });

    source.getFrame('asset', 0);
    await flush();
    fail = true;
    source.getFrame('asset', 0.05);
    await flush();
    expect(source.getFrame('asset', 0.05)).toBe(image);
    expect(errors).toEqual(['asset:decode failed']);

    source.getFrame('asset', 0.05);
    await flush();
    expect(errors).toHaveLength(1);

    source.getFrame('asset', 0.9);
    await flush();
    expect(errors).toHaveLength(1);
    source.dispose();
  });

  it('cancels in-flight work and releases leases on dispose', async () => {
    const control: { resolve: ((value: FrameLeaseLike) => void) | null } = { resolve: null };
    const provider: FrameLeaseProvider = {
      getFrameLease: (_assetId, time) =>
        new Promise<FrameLeaseLike>((resolve) => {
          control.resolve = (value) => resolve(value);
          expect(time).toBe(0);
        }),
    };
    const source = createLeasedFrameSource(() => provider);
    source.getFrame('asset', 0);
    const pending = lease(0, 1 / 30, fakeImage('late'));
    source.dispose();
    control.resolve?.(pending);
    await flush();
    expect(pending.released).toBe(true);
    expect(source.getFrame('asset', 0)).toBeNull();
  });
});

describe('createCompositeFrameSource', () => {
  it('prefers the primary source and falls back for unknown assets', () => {
    const primaryImage = fakeImage('primary');
    const fallbackImage = fakeImage('fallback');
    const primary = createFrameSource({ demo: primaryImage });
    const fallback = createFrameSource({ real: fallbackImage });
    const source = createCompositeFrameSource(primary, fallback);

    expect(source.getFrame('demo', 0)).toBe(primaryImage);
    expect(source.getFrame('real', 0)).toBe(fallbackImage);
    expect(source.getFrame('missing', 0)).toBeNull();
  });

  it('uses the fallback frame key only when the fallback serves the asset', () => {
    const primary = createFrameSource({ demo: fakeImage('demo') });
    const fallback: typeof primary = {
      getFrame: (assetId) => (assetId === 'real' ? fakeImage('real') : null),
      frameKey: (assetId) => (assetId === 'real' ? 'frame-7' : undefined),
    };
    const source = createCompositeFrameSource(primary, fallback);

    expect(source.frameKey?.('demo', 0)).toBeUndefined();
    expect(source.frameKey?.('real', 0)).toBe('frame-7');
  });
});
