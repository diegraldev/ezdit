import { describe, expect, it } from 'vitest';

import {
  buildCursorMask,
  CursorDetector,
  createCursorVisionTracker,
  detectCursor,
  type FrameLike,
  toGray,
} from './cursorVision';

function background(width: number, height: number): FrameLike {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = 45 + ((x * 13 + y * 7) % 70);
      const index = (y * width + x) * 4;
      data[index] = value;
      data[index + 1] = value;
      data[index + 2] = value;
      data[index + 3] = 255;
    }
  }
  return { data, width, height };
}

function drawMask(
  frame: FrameLike,
  mask: Uint8Array,
  size: number,
  left: number,
  top: number,
): void {
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const value = mask[y * size + x] ?? 0;
      if (value === 0) continue;
      const index = ((top + y) * frame.width + left + x) * 4;
      frame.data[index] = value;
      frame.data[index + 1] = value;
      frame.data[index + 2] = value;
    }
  }
}

const SIZE = 16;
const MASK = buildCursorMask('arrow', SIZE);

describe('cursor vision', () => {
  it('detects an arrow that moved between frames', () => {
    const previous = background(320, 180);
    drawMask(previous, MASK, SIZE, 90, 60);
    const current = background(320, 180);
    drawMask(current, MASK, SIZE, 100, 60);

    const detection = detectCursor(current, previous);
    expect(detection).not.toBeNull();
    if (!detection) return;
    expect(detection.shape).toBe('arrow');
    expect(detection.confidence).toBeGreaterThan(0.8);
    expect(detection.x * 320).toBeCloseTo(100 + 0.04 * SIZE, 0);
    expect(detection.y * 180).toBeCloseTo(60 + 0.04 * SIZE, 0);
  });

  it('recognises the pointer silhouette', () => {
    const frame = background(320, 180);
    drawMask(frame, buildCursorMask('pointer', SIZE), SIZE, 150, 40);
    const detection = detectCursor(frame, null);
    expect(detection).not.toBeNull();
    if (!detection) return;
    expect(detection.shape).toBe('pointer');
    expect(detection.confidence).toBeGreaterThan(0.7);
  });

  it('returns null on a static frame without a cursor', () => {
    const frame = background(320, 180);
    const previous = background(320, 180);
    expect(detectCursor(frame, previous)).toBeNull();
  });

  it('tracks across frames with the stateful detector', () => {
    const detector = new CursorDetector();
    const first = background(320, 180);
    drawMask(first, MASK, SIZE, 80, 50);
    expect(detector.detect(first)).not.toBeNull();

    const second = background(320, 180);
    drawMask(second, MASK, SIZE, 120, 50);
    const detection = detector.detect(second);
    expect(detection).not.toBeNull();
    if (!detection) return;
    expect(detection.x * 320).toBeCloseTo(120.6, 0);
  });

  it('downsamples large frames to the working width', () => {
    const frame = background(2000, 1000);
    const gray = toGray(frame, 500);
    expect(gray.factor).toBe(4);
    expect(gray.width).toBe(500);
    expect(gray.height).toBe(250);
    expect(gray.data.length).toBe(500 * 250);
  });

  it('builds masks with a transparent border', () => {
    const mask = buildCursorMask('text', 16);
    expect(mask).toHaveLength(256);
    expect(mask[0]).toBe(25);
    expect(mask[255]).toBe(0);
  });

  it('exposes a tracker that degrades safely without a Worker', () => {
    const tracker = createCursorVisionTracker();
    expect(tracker.available).toBe(false);
    tracker.push(background(32, 32), 1000);
    expect(tracker.samples()).toEqual([]);
    tracker.dispose();
  });
});
