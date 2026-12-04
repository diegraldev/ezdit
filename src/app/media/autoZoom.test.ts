import { describe, expect, it } from 'vitest';
import type { TelemetryEvent, TelemetryTrack } from '@/engine/telemetry/types';
import { createDemoProject } from '@/state/schema';
import { applyAutoZoomToRecording } from './autoZoom';
import { insertMediaAssets } from './placement';

const CANVAS = { width: 1920, height: 1080, fps: 60 };

function track(events: TelemetryEvent[]): TelemetryTrack {
  return {
    version: 1,
    source: 'companion',
    width: 1920,
    height: 1080,
    events: [...events].sort((a, b) => a.t - b.t),
  };
}

function click(t: number, x = 0.5, y = 0.5): TelemetryEvent[] {
  return [
    { kind: 'down', t, x, y, button: 'left' },
    { kind: 'up', t: t + 0.08, x, y, button: 'left' },
  ];
}

function placedRecording() {
  const placed = insertMediaAssets(
    createDemoProject(),
    [{ id: 'take-screen', name: 'Take', kind: 'video', clipKind: 'screen', duration: 12 }],
    { at: 30, canvas: CANVAS },
  );
  return placed.project;
}

describe('applyAutoZoomToRecording', () => {
  it('finds the screen clip by media id and adds blocks with no spotlight', () => {
    const project = placedRecording();
    const result = applyAutoZoomToRecording(project, 'take-screen', track(click(4)));

    expect(result.screenClipId).not.toBeNull();
    expect(result.added).toBe(1);
    expect(result.project.zooms).toHaveLength(1);
    const segment = result.project.zooms?.[0];
    expect(segment?.id.startsWith(`zoom-${String(result.screenClipId?.length)}-`)).toBe(true);
    expect(segment?.spotlight?.enabled).toBe(false);
    expect(segment?.start).toBeGreaterThanOrEqual(30);
  });

  it('leaves the project untouched when the take has no clicks', () => {
    const project = placedRecording();
    const result = applyAutoZoomToRecording(project, 'take-screen', track([]));

    expect(result.added).toBe(0);
    expect(result.project).toBe(project);
  });

  it('returns the same project when no clip uses the recorded media id', () => {
    const project = placedRecording();
    const result = applyAutoZoomToRecording(project, 'missing-take', track(click(2)));

    expect(result).toEqual({ project, added: 0, screenClipId: null });
    expect(project.zooms).toEqual([]);
  });
});
