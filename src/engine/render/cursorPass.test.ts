import { describe, expect, it } from 'vitest';
import { createDemoProject } from '@/state/schema';
import {
  CURSOR_BASE_PX,
  type CursorPoint,
  cursorRipplePoint,
  cursorSpriteMetrics,
  writeCursorPoint,
} from './cursorPass';
import { buildScene } from './layout';
import type { RenderCursor } from './types';

describe('cursorSpriteMetrics', () => {
  it('scales the arrow sprite with the canvas short side', () => {
    const hd = cursorSpriteMetrics('precise', 'arrow', 3.6, 1920, 1080);
    expect(hd.size).toBeCloseTo(CURSOR_BASE_PX * 3.6, 5);
    expect(hd.hotspotX).toBeCloseTo(0.1, 5);
    expect(hd.hotspotY).toBeCloseTo(0.06, 5);
    expect(hd.style).toBe(0);
    expect(hd.shape).toBe(0);

    const uhd = cursorSpriteMetrics('precise', 'arrow', 3.6, 3840, 2160);
    expect(uhd.size).toBeCloseTo(hd.size * 2, 5);
  });

  it('centres text, crosshair and the soft dot', () => {
    const text = cursorSpriteMetrics('precise', 'text', 3, 1920, 1080);
    expect(text.shape).toBe(1);
    expect(text.hotspotX).toBe(0.5);

    const crosshair = cursorSpriteMetrics('outline', 'crosshair', 3, 1920, 1080);
    expect(crosshair.shape).toBe(2);
    expect(crosshair.style).toBe(2);

    const soft = cursorSpriteMetrics('soft', 'arrow', 3.6, 1920, 1080);
    expect(soft.shape).toBe(3);
    expect(soft.hotspotX).toBe(0.5);
    expect(soft.hotspotY).toBe(0.5);
  });
});

describe('writeCursorPoint', () => {
  const project = createDemoProject();
  const scene = buildScene(project, 0);

  it('maps normalized telemetry through a clip rect', () => {
    const out: CursorPoint = { x: 0, y: 0 };
    writeCursorPoint(out, scene, { offsetX: 0, offsetY: 0, scale: 1 }, 2, 0.25, 0.5, 'clip-screen');
    expect(out.x).toBeCloseTo(960, 5);
    expect(out.y).toBeCloseTo(1080, 5);
  });

  it('applies the camera for project-space points', () => {
    const camera = { scale: 2, centerX: 960, centerY: 540 };
    const zoomed = buildScene(project, 0, {
      camera: {
        ...camera,
        velocityX: 0,
        velocityY: 0,
        velocityScale: 0,
      },
    });
    const out: CursorPoint = { x: 0, y: 0 };
    writeCursorPoint(out, zoomed, { offsetX: 10, offsetY: 0, scale: 0.5 }, 1, 0.75, 0.5);
    expect(out.x).toBeCloseTo(970, 5);
    expect(out.y).toBeCloseTo(270, 5);
  });

  it('maps project-space points through the active camera', () => {
    const out: CursorPoint = { x: 0, y: 0 };
    writeCursorPoint(out, scene, { offsetX: 0, offsetY: 0, scale: 1 }, 1, 0.5, 0.5, 'missing');
    expect(out.x).toBeCloseTo(960, 5);
    expect(out.y).toBeCloseTo(540, 5);
  });
});

describe('cursorRipplePoint', () => {
  const base: RenderCursor = { x: 0.5, y: 0.5 };

  it('uses the ripple point only while the ripple is visible', () => {
    expect(cursorRipplePoint(base)).toBeNull();
    expect(cursorRipplePoint({ ...base, rippleActive: true, rippleOpacity: 0 })).toBeNull();
    const point = cursorRipplePoint({
      ...base,
      rippleActive: true,
      rippleOpacity: 0.4,
      rippleX: 0.2,
      rippleY: 0.3,
    });
    expect(point).toEqual({ x: 0.2, y: 0.3 });
  });
});
