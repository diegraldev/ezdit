import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '@/engine/telemetry/types';
import { createDemoProject, type Project } from '@/state/schema';
import { ClipCursor, ProjectCursorSampler } from './clipCursor';

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function sweep(from: number, to: number, x = 0.4): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (let index = 0; index <= 40; index += 1) {
    const progress = index / 40;
    events.push({ kind: 'move', t: from + (to - from) * progress, x, y: 0.5 });
  }
  return events;
}

function withScreen(
  project: Project,
  patch: Partial<Project['tracks'][number]['clips'][number]>,
): Project {
  return {
    ...project,
    tracks: project.tracks.map((trackEntry) => ({
      ...trackEntry,
      clips: trackEntry.clips.map((clip) =>
        clip.id === 'clip-screen' ? { ...clip, ...patch } : clip,
      ),
    })),
  };
}

function screenProject(patch: Parameters<typeof withScreen>[1] = {}): Project {
  return withScreen(createDemoProject(), {
    start: 10,
    sourceIn: 5,
    duration: 20,
    ...patch,
  });
}

function cursorFor(style: 'precise' | 'soft' | 'outline' = 'precise'): ClipCursor {
  return new ClipCursor(track(sweep(4, 8)), {
    clipId: 'clip-screen',
    style,
    size: 1,
    idleHide: 1.5,
  });
}

describe('ClipCursor timeline mapping', () => {
  it('maps timeline time to source time through start and sourceIn', () => {
    const project = screenProject();
    const cursor = new ClipCursor(track(sweep(4, 8)), {
      clipId: 'clip-screen',
      style: 'soft',
      size: 2,
      idleHide: 0.8,
    });
    const sampler = new ProjectCursorSampler(project, new Map([['clip-screen', cursor]]));

    const framed = sampler.sample(12);
    const direct = cursor.sampleSource(7);

    expect(framed).not.toBeNull();
    expect(framed?.clipId).toBe('clip-screen');
    expect(framed?.x).toBeCloseTo(direct.x, 6);
    expect(framed?.y).toBeCloseTo(direct.y, 6);
    expect(framed?.style).toBe('soft');
    expect(framed?.size).toBeCloseTo(direct.size, 6);
  });

  it('hides the cursor outside the clip window and after idle input', () => {
    const project = screenProject();
    const cursor = new ClipCursor(track(sweep(4, 5)), {
      clipId: 'clip-screen',
      size: 1,
      idleHide: 0.5,
    });
    const sampler = new ProjectCursorSampler(project, new Map([['clip-screen', cursor]]));

    expect(sampler.sample(9.9)).toBeNull();
    expect(sampler.sample(10.1)).not.toBeNull();

    // Source 6.5 is 1.5 s after the last move (source 5) with a 0.5 s idle window.
    const idle = sampler.sample(11.5);
    expect(idle).not.toBeNull();
    expect(idle?.visible).toBe(false);
    expect(idle?.opacity).toBe(0);
  });

  it('reuses one output object per sampler', () => {
    const sampler = new ProjectCursorSampler(
      screenProject(),
      new Map([['clip-screen', cursorFor()]]),
    );
    const first = sampler.sample(12);
    const second = sampler.sample(12.1);
    expect(first).toBe(second);
  });
});

describe('ProjectCursorSampler guards', () => {
  it('returns null without telemetry', () => {
    const sampler = new ProjectCursorSampler(screenProject(), new Map());
    expect(sampler.sample(12)).toBeNull();
  });

  it('ignores non-screen clips even when a cursor is registered', () => {
    const project = createDemoProject();
    const cursor = new ClipCursor(track(sweep(0, 3)), { clipId: 'clip-webcam' });
    const sampler = new ProjectCursorSampler(project, new Map([['clip-webcam', cursor]]));
    expect(sampler.sample(1)).toBeNull();
  });

  it('honours effects.cursor being off', () => {
    const project = withScreen(screenProject(), {
      effects: { cursor: false, motionBlur: 0 },
    });
    const sampler = new ProjectCursorSampler(project, new Map([['clip-screen', cursorFor()]]));
    expect(sampler.sample(12)).toBeNull();
  });

  it('prefers the top-most screen clip with telemetry', () => {
    const base = screenProject();
    const sourceClip = base.tracks[1]?.clips[0];
    if (!sourceClip) throw new Error('demo screen clip missing');
    const topTrack = {
      id: 'track-top',
      kind: 'video' as const,
      name: 'Top screen',
      muted: false,
      locked: false,
      clips: [
        {
          ...sourceClip,
          id: 'clip-top-screen',
          name: 'Top screen',
          start: 0,
          duration: 20,
          effects: { cursor: true, motionBlur: 0, cursorStyle: 'outline' as const },
        },
      ],
    };
    const project: Project = { ...base, tracks: [topTrack, ...base.tracks] };
    const sampler = new ProjectCursorSampler(
      project,
      new Map([
        ['clip-screen', cursorFor('precise')],
        [
          'clip-top-screen',
          new ClipCursor(track(sweep(0, 4)), {
            clipId: 'clip-top-screen',
            style: 'outline',
          }),
        ],
      ]),
    );

    expect(sampler.sample(2)?.clipId).toBe('clip-top-screen');
    expect(sampler.sample(2)?.style).toBe('outline');
  });
});
