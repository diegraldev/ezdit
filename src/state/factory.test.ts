import { describe, expect, it } from 'vitest';
import { createEmptyProject } from './factory';
import { PROJECT_VERSION } from './schema';

describe('createEmptyProject', () => {
  it('creates a versioned project with a video and an audio track', () => {
    const project = createEmptyProject('  Launch demo  ');
    expect(project.name).toBe('Launch demo');
    expect(project.version).toBe(PROJECT_VERSION);
    expect(project.tracks.map((track) => track.kind)).toEqual(['video', 'audio']);
    expect(project.tracks.every((track) => track.clips.length === 0)).toBe(true);
    expect(project.captions).toEqual([]);
    expect(project.canvas).toEqual({ width: 1920, height: 1080, fps: 60 });
  });

  it('falls back to a title and gives every project a unique id', () => {
    const first = createEmptyProject('   ');
    const second = createEmptyProject();
    expect(first.name).toBe('Untitled project');
    expect(first.id).not.toBe(second.id);
  });
});
