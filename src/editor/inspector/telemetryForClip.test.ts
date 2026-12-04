import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '@/engine/telemetry/types';
import { createDemoProject, type Project } from '@/state/schema';
import {
  findTelemetryForClip,
  parseTelemetryTrack,
  type TelemetryLookup,
} from './telemetryForClip';

function withMediaId(project: Project, clipId: string, mediaId: string): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => (clip.id === clipId ? { ...clip, mediaId } : clip)),
    })),
  };
}

function screenProject(): Project {
  return withMediaId(createDemoProject(), 'clip-screen', 'take-screen');
}

const down: TelemetryEvent = { kind: 'down', t: 1, x: 0.5, y: 0.4, button: 'left' };
const up: TelemetryEvent = { kind: 'up', t: 1.1, x: 0.5, y: 0.4, button: 'left' };

function validTrack(): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [up, down],
    hudRects: [{ t: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2 }],
  };
}

function lookupFor(track: unknown): TelemetryLookup {
  return {
    getAsset: async () => ({ telemetryId: 'take-telemetry.json' }),
    getBlob: async () => new Blob([JSON.stringify(track)], { type: 'application/json' }),
  };
}

describe('parseTelemetryTrack', () => {
  it('keeps known events, sorts them and preserves hud rects', () => {
    const parsed = parseTelemetryTrack({
      ...validTrack(),
      events: [
        up,
        down,
        { kind: 'move', t: 'not-a-number', x: 0.2, y: 0.3 },
        {
          kind: 'key',
          t: 2,
          key: 'a',
          code: 'KeyA',
          down: true,
          modifiers: { ctrl: false, shift: false, alt: false, meta: false },
        },
      ],
      hudRects: [
        { t: 0, x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
        { t: 'bad', x: 1, y: 1, w: 1, h: 1 },
      ],
    });

    expect(parsed?.events.map((event) => event.kind)).toEqual(['down', 'up', 'key']);
    expect(parsed?.events.map((event) => event.t)).toEqual([1, 1.1, 2]);
    expect(parsed?.hudRects).toHaveLength(1);
  });

  it('rejects incompatible tracking payloads', () => {
    expect(parseTelemetryTrack(null)).toBeNull();
    expect(parseTelemetryTrack({ ...validTrack(), version: 2 })).toBeNull();
    expect(parseTelemetryTrack({ ...validTrack(), source: 'unknown' })).toBeNull();
    expect(parseTelemetryTrack({ ...validTrack(), events: 'nope' })).toBeNull();
    expect(parseTelemetryTrack({ ...validTrack(), width: 0 })).toBeNull();
  });
});

describe('findTelemetryForClip', () => {
  it('follows clip media id → telemetry id → stored JSON', async () => {
    const track = await findTelemetryForClip(
      screenProject(),
      'clip-screen',
      lookupFor(validTrack()),
    );

    expect(track).not.toBeNull();
    expect(track?.events).toHaveLength(2);
    expect(track?.source).toBe('companion');
  });

  it('returns null for non-screen clips', async () => {
    const project = withMediaId(createDemoProject(), 'clip-webcam', 'take-webcam');
    await expect(
      findTelemetryForClip(project, 'clip-webcam', lookupFor(validTrack())),
    ).resolves.toBe(null);
  });

  it('returns null when the media record has no telemetry id or the blob is gone', async () => {
    const missingId: TelemetryLookup = {
      getAsset: async () => ({}),
      getBlob: async () => null,
    };
    await expect(
      findTelemetryForClip(screenProject(), 'clip-screen', missingId),
    ).resolves.toBeNull();

    const missingBlob: TelemetryLookup = {
      getAsset: async () => ({ telemetryId: 'take-telemetry.json' }),
      getBlob: async () => null,
    };
    await expect(
      findTelemetryForClip(screenProject(), 'clip-screen', missingBlob),
    ).resolves.toBeNull();
  });

  it('returns null for malformed JSON and swallowed storage errors', async () => {
    const malformed: TelemetryLookup = {
      getAsset: async () => ({ telemetryId: 'take-telemetry.json' }),
      getBlob: async () => new Blob(['{not json']),
    };
    await expect(
      findTelemetryForClip(screenProject(), 'clip-screen', malformed),
    ).resolves.toBeNull();

    const throwing: TelemetryLookup = {
      getAsset: async () => {
        throw new Error('IndexedDB unavailable');
      },
      getBlob: async () => null,
    };
    await expect(
      findTelemetryForClip(screenProject(), 'clip-screen', throwing),
    ).resolves.toBeNull();
  });
});
