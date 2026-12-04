import { describe, expect, it } from 'vitest';
import type { TelemetryTrack } from '@/engine/telemetry/types';
import { createDemoProject, type Project } from '@/state/schema';
import type { TelemetryLookup } from '@/storage/telemetry';
import { loadClipCursors, telemetrySignature } from './loadCursors';

function withMediaId(project: Project, clipId: string, mediaId: string): Project {
  return {
    ...project,
    tracks: project.tracks.map((track) => ({
      ...track,
      clips: track.clips.map((clip) => (clip.id === clipId ? { ...clip, mediaId } : clip)),
    })),
  };
}

function demoTrack(): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [
      { kind: 'move', t: 1, x: 0.2, y: 0.3 },
      { kind: 'move', t: 2, x: 0.5, y: 0.5 },
    ],
  };
}

function lookup(track: unknown): TelemetryLookup {
  return {
    getAsset: async () => ({ telemetryId: 'take-telemetry.json' }),
    getBlob: async () => new Blob([JSON.stringify(track)], { type: 'application/json' }),
  };
}

describe('loadClipCursors', () => {
  it('builds a cursor for screen clips with stored telemetry', async () => {
    const project = withMediaId(createDemoProject(), 'clip-screen', 'take-screen');
    const cursors = await loadClipCursors(project, { lookup: lookup(demoTrack()) });

    expect([...cursors.keys()]).toEqual(['clip-screen']);
    const cursor = cursors.get('clip-screen');
    expect(cursor?.clipId).toBe('clip-screen');
    expect(cursor?.overlay.sample(1.5).visible).toBe(true);
  });

  it('skips non-screen clips and clips without telemetry', async () => {
    const project = withMediaId(createDemoProject(), 'clip-webcam', 'take-webcam');
    const cursors = await loadClipCursors(project, { lookup: lookup(demoTrack()) });
    expect(cursors.size).toBe(0);
  });

  it('keeps sending clip appearance into the overlay options', async () => {
    const base = withMediaId(createDemoProject(), 'clip-screen', 'take-screen');
    const project: Project = {
      ...base,
      tracks: base.tracks.map((track) => ({
        ...track,
        clips: track.clips.map((clip) =>
          clip.id === 'clip-screen'
            ? {
                ...clip,
                effects: {
                  ...clip.effects,
                  cursorStyle: 'outline' as const,
                  cursorSize: 2.4,
                  cursorIdleHide: 0.4,
                },
              }
            : clip,
        ),
      })),
    };
    const cursors = await loadClipCursors(project, { lookup: lookup(demoTrack()) });
    const sample = cursors.get('clip-screen')?.sampleSource(1.5);
    expect(sample?.style).toBe('outline');
    expect(sample?.size).toBeGreaterThan(3.6);
  });

  it('telemetrySignature tracks media changes only', () => {
    const project = withMediaId(createDemoProject(), 'clip-screen', 'take-screen');
    expect(telemetrySignature(project)).toContain('clip-screen');
    expect(telemetrySignature(project)).toBe(telemetrySignature({ ...project }));
    expect(telemetrySignature(withMediaId(project, 'clip-screen', 'take-2'))).not.toBe(
      telemetrySignature(project),
    );
  });
});
