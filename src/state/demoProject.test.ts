import { describe, expect, it } from 'vitest';
import { createDemoProject, findClip } from './schema';

describe('demo project', () => {
  it('opens on a clean 16:9 stage', () => {
    const project = createDemoProject();
    const screen = findClip(project, 'clip-screen');

    expect(project.background.type).toBe('gradient');
    expect(project.background.padding).toBe(0);
    expect(project.canvas).toEqual({ width: 1920, height: 1080, fps: 60 });
    expect(screen?.transform).toMatchObject({
      x: 0,
      y: 0,
      width: 1920,
      height: 1080,
      radius: 0,
    });
    expect(screen?.frame).toBeUndefined();
  });

  it('keeps the webcam bubble above the screen take', () => {
    const project = createDemoProject();
    const webcam = findClip(project, 'clip-webcam');

    expect(webcam?.mask?.shape).toBe('circle');
    expect(webcam?.transform.width).toBe(webcam?.transform.height);
    expect(webcam?.transform.x).toBeGreaterThan(project.canvas.width / 2);
    expect(webcam?.transform.y).toBeGreaterThan(project.canvas.height / 2);
  });
});
