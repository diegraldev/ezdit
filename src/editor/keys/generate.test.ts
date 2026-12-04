import { describe, expect, it } from 'vitest';
import type { KeyModifiers, TelemetryEvent, TelemetryTrack } from '@/engine/telemetry/types';
import {
  type Clip,
  createDemoProject,
  DEFAULT_KEYSTROKE_STYLE,
  type Project,
  type Track,
} from '@/state/schema';
import {
  applyKeystrokesFromTelemetry,
  applySfxFromTelemetry,
  clearKeystrokesForClip,
  clearSfxForClip,
  planKeystrokeBlocks,
  SFX_KEYS_TRACK_ID,
  SFX_TRACK_ID,
} from './generate';
import {
  addKeystrokeBlock,
  createKeystrokeBlock,
  keyLaneLayout,
  moveKeystrokeBlock,
  removeKeystrokeBlock,
  trimKeystrokeBlock,
  updateKeystrokeBlockText,
  visibleKeystrokes,
} from './lane';

const NO_MODS: KeyModifiers = { ctrl: false, shift: false, alt: false, meta: false };

function screenClip(start = 5, duration = 10, sourceIn = 2): Clip {
  return {
    id: 'clip-screen',
    name: 'Screen',
    kind: 'screen',
    start,
    duration,
    sourceIn,
    mediaId: 'asset-1',
    transform: {
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      scale: 1,
      rotation: 0,
      opacity: 1,
      radius: 0,
    },
    keyframes: {},
    volume: 1,
    fadeIn: 0,
    fadeOut: 0,
    videoFadeIn: 0,
    videoFadeOut: 0,
    muted: false,
    effects: { cursor: true, motionBlur: 0 },
  };
}

function project(): Project {
  const base = createDemoProject();
  const video: Track = {
    id: 'track-video',
    kind: 'video',
    name: 'Video',
    muted: false,
    locked: false,
    clips: [screenClip()],
  };
  const audio: Track = {
    id: 'track-mic',
    kind: 'audio',
    name: 'Microphone',
    muted: false,
    locked: false,
    clips: [],
  };
  return {
    ...base,
    tracks: [video, audio],
    captions: [],
    zooms: [],
    keystrokeStyle: { ...DEFAULT_KEYSTROKE_STYLE },
  };
}

function key(t: number, value: string): TelemetryEvent {
  return {
    kind: 'key',
    t,
    key: value,
    code: `Key${value.toUpperCase()}`,
    modifiers: NO_MODS,
    down: true,
  };
}

function telemetry(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

describe('planKeystrokeBlocks', () => {
  it('maps source seconds through the clip window and namespaces ids', () => {
    const clip = screenClip();
    const blocks = planKeystrokeBlocks(
      clip,
      telemetry([key(2.5, 'a'), key(2.6, 'b'), key(2.7, 'c')]),
    );
    expect(blocks).toHaveLength(1);
    expect(blocks[0]?.id).toBe('key-clip-screen-0');
    expect(blocks[0]?.text).toBe('abc');
    expect(blocks[0]?.start).toBe(5.5);
  });

  it('drops chips outside the clip and clamps partial ones', () => {
    const clip = screenClip(5, 2, 0);
    const blocks = planKeystrokeBlocks(
      clip,
      telemetry([key(0.1, 'a'), key(0.2, 'b'), key(9, 'Z')]),
    );
    expect(blocks).toHaveLength(1);
    for (const block of blocks) {
      expect(block.start).toBeGreaterThanOrEqual(5);
      expect(block.end).toBeLessThanOrEqual(7);
    }
  });

  it('honours hideTyping', () => {
    const clip = screenClip(0, 10, 0);
    const blocks = planKeystrokeBlocks(clip, telemetry([key(1, 'a'), key(1.1, 'b')]), {
      hideTyping: true,
    });
    expect(blocks).toEqual([]);
  });
});

describe('applyKeystrokesFromTelemetry', () => {
  it('adds blocks and replaces only generated ones on regeneration', () => {
    const events = telemetry([key(2.5, 'a'), key(2.6, 'b')]);
    const manual = createKeystrokeBlock('manual-1', 1, 'Enter');
    const first = applyKeystrokesFromTelemetry(
      addKeystrokeBlock(project(), manual),
      'clip-screen',
      events,
    );
    expect(first.added).toBe(1);
    expect(first.project.keystrokes).toHaveLength(2);

    const second = applyKeystrokesFromTelemetry(first.project, 'clip-screen', events);
    expect(second.project.keystrokes).toHaveLength(2);
    expect(second.removed).toBe(1);
    expect(second.project.keystrokes?.some((block) => block.id === 'manual-1')).toBe(true);
  });

  it('clears generated blocks for one clip only', () => {
    const events = telemetry([key(2.5, 'a'), key(2.6, 'b')]);
    const generated = applyKeystrokesFromTelemetry(project(), 'clip-screen', events).project;
    const cleared = clearKeystrokesForClip(generated, 'clip-screen');
    expect(cleared.removed).toBe(1);
    expect(cleared.project.keystrokes).toEqual([]);
  });

  it('is a no-op for an unknown clip', () => {
    const base = project();
    const result = applyKeystrokesFromTelemetry(base, 'missing', telemetry([]));
    expect(result.project).toBe(base);
  });
});

describe('applySfxFromTelemetry', () => {
  it('creates click SFX on an SFX track at the mapped click times', () => {
    const events: TelemetryEvent[] = [
      { kind: 'down', t: 2.5, x: 0.2, y: 0.3, button: 'left' },
      { kind: 'up', t: 2.6, x: 0.2, y: 0.3, button: 'left' },
    ];
    const result = applySfxFromTelemetry(project(), 'clip-screen', telemetry(events));
    expect(result.ok).toBe(true);
    expect(result.clicks).toBe(1);
    const track = result.project.tracks.find((candidate) => candidate.id === SFX_TRACK_ID);
    const clip = track?.clips[0];
    expect(clip?.mediaId).toBe('sfx-click');
    expect(clip?.start).toBeCloseTo(5.5, 5);
    expect(clip?.duration).toBeCloseTo(0.07, 5);
    expect(clip?.sourceIn).toBe(0);
    expect(clip?.volume).toBe(1);
  });

  it('groups typing bursts into one bed clip on the keys track', () => {
    const events = [key(2.5, 'a'), key(2.6, 'b'), key(2.7, 'c')];
    const result = applySfxFromTelemetry(project(), 'clip-screen', telemetry(events));
    expect(result.bursts).toBe(1);
    const track = result.project.tracks.find((candidate) => candidate.id === SFX_KEYS_TRACK_ID);
    const clip = track?.clips[0];
    expect(clip?.mediaId).toBe('sfx-typing');
    expect(clip?.start).toBeCloseTo(5.5, 5);
    expect((clip?.duration ?? 0) > 0.3).toBe(true);
    expect(clip?.volume).toBeCloseTo(0.6, 5);
    expect((clip?.sourceIn ?? -1) >= 0).toBe(true);
  });

  it('splits a long typing burst into bed-length chunks that still cover it', () => {
    const events = Array.from({ length: 40 }, (_, index) =>
      key(2.5 + index * 0.1, String.fromCharCode(97 + (index % 26))),
    );
    const result = applySfxFromTelemetry(project(), 'clip-screen', telemetry(events));
    expect(result.bursts).toBe(1);
    const track = result.project.tracks.find((candidate) => candidate.id === SFX_KEYS_TRACK_ID);
    const clips = track?.clips ?? [];
    expect(clips.length).toBeGreaterThan(1);
    for (const clip of clips) {
      expect(clip.mediaId).toBe('sfx-typing');
      expect(clip.duration).toBeLessThanOrEqual(2.6);
    }
    const covered = clips.reduce((sum, clip) => sum + clip.duration, 0);
    expect(covered).toBeGreaterThan(3.9);
  });

  it('is idempotent: regenerating replaces the generated clips', () => {
    const events: TelemetryEvent[] = [
      { kind: 'down', t: 2.5, x: 0.2, y: 0.3, button: 'left' },
      ...['a', 'b', 'c'].map((value, index) => key(2.6 + index * 0.1, value)),
    ];
    const first = applySfxFromTelemetry(project(), 'clip-screen', telemetry(events));
    const second = applySfxFromTelemetry(first.project, 'clip-screen', telemetry(events));
    expect(second.removed).toBe(first.clicks + first.bursts);
    const clips = second.project.tracks.flatMap((track) => track.clips);
    expect(clips.filter((clip) => clip.id.startsWith('sfx-'))).toHaveLength(2);
  });

  it('keeps manual clips on the SFX track', () => {
    const manual: Clip = {
      ...screenClip(1, 0.5),
      id: 'sfx-manual',
      kind: 'audio',
      mediaId: 'sfx-click',
      name: 'Manual click',
    };
    const base = project();
    const withTrack: Project = {
      ...base,
      tracks: [
        ...base.tracks,
        {
          id: SFX_TRACK_ID,
          kind: 'audio',
          name: 'SFX',
          muted: false,
          locked: false,
          clips: [manual],
        },
      ],
    };
    const result = applySfxFromTelemetry(
      withTrack,
      'clip-screen',
      telemetry([{ kind: 'down', t: 2.5, x: 0.2, y: 0.3, button: 'left' }]),
    );
    const track = result.project.tracks.find((candidate) => candidate.id === SFX_TRACK_ID);
    expect(track?.clips.map((clip) => clip.id)).toContain('sfx-manual');
    expect(track?.clips).toHaveLength(2);
  });

  it('fails cleanly when the generated SFX track is locked', () => {
    const base = project();
    const locked: Project = {
      ...base,
      tracks: [
        ...base.tracks,
        {
          id: SFX_TRACK_ID,
          kind: 'audio',
          name: 'SFX',
          muted: false,
          locked: true,
          clips: [],
        },
      ],
    };
    const result = applySfxFromTelemetry(
      locked,
      'clip-screen',
      telemetry([{ kind: 'down', t: 2.5, x: 0.2, y: 0.3, button: 'left' }]),
    );
    expect(result.ok).toBe(false);
    expect(result.clicks).toBe(0);
  });

  it('clears generated SFX without touching manual clips', () => {
    const events: TelemetryEvent[] = [{ kind: 'down', t: 2.5, x: 0.2, y: 0.3, button: 'left' }];
    const generated = applySfxFromTelemetry(project(), 'clip-screen', telemetry(events)).project;
    const cleared = clearSfxForClip(generated, 'clip-screen');
    expect(cleared.removed).toBe(1);
    const remaining = cleared.project.tracks.flatMap((track) =>
      track.clips.filter((clip) => clip.mediaId === 'sfx-click' || clip.mediaId === 'sfx-typing'),
    );
    expect(remaining).toEqual([]);
  });
});

describe('keystroke lane', () => {
  it('adds lane height only when blocks exist', () => {
    const layout = { captionsTop: 200, captionsHeight: 30, totalHeight: 230 };
    expect(keyLaneLayout(layout, []).height).toBe(0);
    expect(keyLaneLayout(layout, []).totalHeight).toBe(230);
    const withBlocks = keyLaneLayout(layout, [createKeystrokeBlock('a', 1)]);
    expect(withBlocks.top).toBe(230);
    expect(withBlocks.totalHeight).toBe(260);
  });

  it('moves, trims and retitles a block', () => {
    const base = addKeystrokeBlock(project(), createKeystrokeBlock('k', 2, '⌘K'));
    const moved = moveKeystrokeBlock(base, 'k', 4);
    expect(moved.keystrokes?.[0]?.start).toBe(4);
    expect(moved.keystrokes?.[0]?.end).toBe(5);

    const trimmed = trimKeystrokeBlock(moved, 'k', 'end', 6.5);
    expect(trimmed.keystrokes?.[0]?.end).toBe(6.5);

    const retitled = updateKeystrokeBlockText(trimmed, 'k', '  Enter  ');
    expect(retitled.keystrokes?.[0]?.text).toBe('Enter');
    expect(retitled.keystrokes?.[0]?.keys).toEqual(['Enter']);

    const removed = removeKeystrokeBlock(retitled, 'k');
    expect(removed.keystrokes).toEqual([]);
  });

  it('never trims a block below the minimum duration', () => {
    const base = addKeystrokeBlock(project(), createKeystrokeBlock('k', 2));
    const trimmed = trimKeystrokeBlock(base, 'k', 'end', 1);
    expect(trimmed.keystrokes?.[0]?.end).toBeGreaterThan(2);
  });

  it('filters blocks to the visible range', () => {
    const blocks = [createKeystrokeBlock('a', 1), createKeystrokeBlock('b', 10)];
    expect(visibleKeystrokes(blocks, { start: 0, end: 2 }).map((block) => block.id)).toEqual(['a']);
    expect(visibleKeystrokes(blocks, { start: 0, end: 20 })).toHaveLength(2);
  });
});
