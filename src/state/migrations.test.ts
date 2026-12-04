import { describe, expect, it } from 'vitest';
import { migrateProject, migrateProjectJson, ProjectLoadError, projectVersion } from './migrations';
import { PROJECT_VERSION } from './schema';

const legacy = {
  id: 'legacy-project',
  name: 'Legacy',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-02T00:00:00.000Z',
  customField: 'kept',
  tracks: [
    {
      id: 'audio-track',
      kind: 'audio',
      name: 'Mic',
      clips: [{ id: 'audio-clip', kind: 'audio', start: 4, duration: 2 }],
    },
    {
      id: 'video-track',
      kind: 'video',
      name: 'Screen',
      clips: [
        {
          id: 'video-clip',
          kind: 'screen',
          start: 0,
          duration: 10,
          crossfade: 1,
          customClipField: 42,
        },
      ],
    },
  ],
};

describe('migrateProject', () => {
  it('upgrades unversioned projects and fills defaults', () => {
    expect(projectVersion(legacy)).toBe(0);
    const project = migrateProject(legacy);
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.canvas).toEqual({ width: 1920, height: 1080, fps: 60 });
    expect(project.background.type).toBe('gradient');
    expect(project.captions).toEqual([]);
    expect(project.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);

    const clip = project.tracks[0]?.clips[0];
    expect(clip?.id).toBe('video-clip');
    expect(clip?.transform).toMatchObject({ width: 1920, height: 1080, opacity: 1, scale: 1 });
    expect(clip?.volume).toBe(1);
    expect(clip?.crossfade).toBe(1);
    expect(clip?.effects.cursor).toBe(true);
  });

  it('preserves unknown fields for future versions', () => {
    const project = migrateProject(legacy);
    expect((project as unknown as { customField: string }).customField).toBe('kept');
    const clip = project.tracks[0]?.clips[0];
    if (!clip) throw new Error('expected a clip');
    expect((clip as unknown as { customClipField: number }).customClipField).toBe(42);
  });

  it('preserves additive cursor settings and clamps their ranges', () => {
    const project = migrateProject({
      ...legacy,
      tracks: [
        {
          id: 'v',
          kind: 'video',
          clips: [
            {
              id: 'clip',
              kind: 'screen',
              start: 0,
              duration: 4,
              effects: {
                cursor: true,
                motionBlur: 0.2,
                cursorStyle: 'outline',
                cursorSize: 9,
                cursorIdleHide: 0.1,
              },
            },
            {
              id: 'clip-unknown',
              kind: 'screen',
              start: 5,
              duration: 4,
              effects: { cursor: true, cursorStyle: 'sparkle' },
            },
          ],
        },
      ],
    });
    const [outline, unknown] = project.tracks[0]?.clips ?? [];
    expect(outline?.effects.cursorStyle).toBe('outline');
    expect(outline?.effects.cursorSize).toBe(4);
    expect(outline?.effects.cursorIdleHide).toBeCloseTo(0.1, 5);
    expect(unknown?.effects.cursorStyle).toBeUndefined();
  });

  it('sorts clips and keeps media references', () => {
    const project = migrateProject({
      ...legacy,
      tracks: [
        {
          id: 'v',
          kind: 'video',
          clips: [
            { id: 'b', kind: 'video', start: 8, duration: 2, mediaId: 'media-b' },
            { id: 'a', kind: 'video', start: 1, duration: 2, mediaId: 'media-a' },
          ],
        },
      ],
    });
    const clips = project.tracks[0]?.clips ?? [];
    expect(clips.map((clip) => clip.id)).toEqual(['a', 'b']);
    expect(clips.every((clip) => clip.mediaId?.startsWith('media-'))).toBe(true);
  });

  it('rejects newer project versions with a readable message', () => {
    expect(() => migrateProject({ ...legacy, version: PROJECT_VERSION + 1 })).toThrow(
      /newer version/i,
    );
  });

  it('rejects damaged data', () => {
    expect(() => migrateProject(null)).toThrow(ProjectLoadError);
    expect(() => migrateProject({ version: -1 })).toThrow(/damaged/i);
    expect(() => migrateProject({ version: 'one' })).toThrow(/damaged/i);
    expect(() => migrateProject({ version: 0.5 })).toThrow(/damaged/i);
  });
});

describe('migrateProjectJson', () => {
  it('parses and upgrades JSON', () => {
    const project = migrateProjectJson(JSON.stringify(legacy));
    expect(project.id).toBe('legacy-project');
    expect(project.version).toBe(PROJECT_VERSION);
  });

  it('reports invalid JSON as a load error', () => {
    expect(() => migrateProjectJson('{ nope')).toThrow(/not valid JSON/i);
  });
});
