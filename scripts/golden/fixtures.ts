import type {
  KeyModifiers,
  MouseButton,
  TelemetryEvent,
  TelemetryTrack,
} from '@/engine/telemetry/types';
import type { Caption, Clip, Project, Track, Transform } from '@/state/schema';

export const NO_MODS: KeyModifiers = { ctrl: false, shift: false, alt: false, meta: false };

export const TRANSFORM: Transform = {
  x: 0,
  y: 0,
  width: 1920,
  height: 1080,
  scale: 1,
  rotation: 0,
  opacity: 1,
  radius: 0,
};

export function makeClip(id: string, overrides: Partial<Clip> = {}): Clip {
  return {
    id,
    name: id,
    kind: 'audio',
    start: 0,
    duration: 2,
    sourceIn: 0,
    mediaId: `asset-${id}`,
    transform: { ...TRANSFORM },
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

export function makeTrack(
  id: string,
  kind: Track['kind'],
  clips: Clip[],
  overrides: Partial<Track> = {},
): Track {
  return { id, kind, name: id, muted: false, locked: false, clips, ...overrides };
}

export function makeProject(tracks: Track[], captions: Caption[] = []): Project {
  return {
    version: 1,
    id: 'project',
    name: 'Project',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    canvas: { width: 1920, height: 1080, fps: 60 },
    background: { type: 'gradient', from: '#000000', to: '#111111', angle: 0, blur: 0 },
    tracks,
    captions,
  };
}

export function move(t: number, x: number, y = 0.5): TelemetryEvent {
  return { kind: 'move', t, x, y };
}

export function click(t: number, x = 0.5, y = 0.5, button: MouseButton = 'left'): TelemetryEvent[] {
  return [
    { kind: 'down', t, x, y, button },
    { kind: 'up', t: t + 0.08, x, y, button },
  ];
}

export function keyEvent(
  t: number,
  value: string,
  code: string,
  modifiers: Partial<KeyModifiers> = {},
  down = true,
): TelemetryEvent {
  return { kind: 'key', t, key: value, code, modifiers: { ...NO_MODS, ...modifiers }, down };
}

export function telemetry(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

export function sweep(
  fromX: number,
  toX: number,
  from: number,
  to: number,
  count = 60,
  y = 0.5,
): TelemetryEvent[] {
  const events: TelemetryEvent[] = [];
  for (let index = 0; index <= count; index += 1) {
    const progress = index / count;
    events.push({
      kind: 'move',
      t: from + (to - from) * progress,
      x: fromX + (toX - fromX) * progress,
      y,
    });
  }
  return events;
}
