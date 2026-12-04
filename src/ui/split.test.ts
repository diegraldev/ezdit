import { describe, expect, it } from 'vitest';
import { keyboardResizeDelta, resizeFromDelta, resolvePanelSize } from './split';

const bounds = { min: 200, max: 400, fallback: 280 };

describe('resolvePanelSize', () => {
  it('uses the fallback when nothing is stored', () => {
    expect(resolvePanelSize(null, bounds)).toBe(280);
  });

  it('clamps stale stored sizes into the current bounds', () => {
    expect(resolvePanelSize('120', bounds)).toBe(200);
    expect(resolvePanelSize('900', bounds)).toBe(400);
    expect(resolvePanelSize('320', bounds)).toBe(320);
  });

  it('falls back for garbage', () => {
    expect(resolvePanelSize('nope', bounds)).toBe(280);
    expect(resolvePanelSize('', bounds)).toBe(280);
  });
});

describe('resizeFromDelta', () => {
  it('grows left panels to the right', () => {
    expect(resizeFromDelta(280, 40, bounds)).toBe(320);
  });

  it('grows right panels when dragging left', () => {
    expect(resizeFromDelta(280, -40, bounds, true)).toBe(320);
  });

  it('never escapes the bounds', () => {
    expect(resizeFromDelta(280, 500, bounds)).toBe(400);
    expect(resizeFromDelta(280, -500, bounds)).toBe(200);
  });
});

describe('keyboardResizeDelta', () => {
  it('accelerates with shift and slows with alt', () => {
    expect(keyboardResizeDelta(16, false, false)).toBe(16);
    expect(keyboardResizeDelta(16, true, false)).toBe(64);
    expect(keyboardResizeDelta(16, false, true)).toBe(4);
  });
});
