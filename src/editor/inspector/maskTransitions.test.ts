import { describe, expect, it } from 'vitest';
import type { MaskStyle } from '@/state/schema';
import {
  addMaskTransition,
  clearMaskTransitions,
  DEFAULT_MASK_TRANSITION,
  MAX_MASK_TRANSITION,
  MIN_MASK_TRANSITION,
  maskShapeAt,
  maskTransitionDuration,
  maskTransitions,
  removeMaskTransition,
  setMaskTransitionDuration,
  withMaskShape,
} from './maskTransitions';

const base: MaskStyle = { shape: 'rounded', borderWidth: 2, borderColor: '#fff' };

describe('maskShapeAt', () => {
  it('holds the base shape until the first morph and targets each keyframe after it', () => {
    const mask = addMaskTransition(addMaskTransition(base, 2, 'circle'), 6, 'rectangle');
    expect(maskShapeAt(mask, 1)).toBe('rounded');
    expect(maskShapeAt(mask, 2)).toBe('circle');
    expect(maskShapeAt(mask, 4)).toBe('circle');
    expect(maskShapeAt(mask, 6)).toBe('rectangle');
    expect(maskShapeAt(undefined, 3)).toBe('rounded');
  });
});

describe('addMaskTransition', () => {
  it('sorts keyframes, keeps the base shape and replaces same-time edits', () => {
    const mask = addMaskTransition(addMaskTransition(base, 8, 'full'), 2, 'circle');
    expect(mask.shape).toBe('rounded');
    expect(maskTransitions(mask).map((frame) => frame.shape)).toEqual(['circle', 'full']);

    const replaced = addMaskTransition(mask, 2.01, 'rectangle');
    expect(maskTransitions(replaced)).toHaveLength(2);
    expect(maskTransitions(replaced)[0]?.shape).toBe('rectangle');
  });

  it('clamps duration and time', () => {
    const mask = addMaskTransition(base, -4, 'square', 9);
    const frame = maskTransitions(mask)[0];
    expect(frame?.time).toBe(0);
    expect(frame?.duration).toBe(MAX_MASK_TRANSITION);
  });

  it('creates a base shape when the layer had no mask', () => {
    const mask = addMaskTransition(undefined, 1, 'circle');
    expect(mask.shape).toBe('circle');
    expect(maskTransitions(mask)).toHaveLength(1);
  });
});

describe('withMaskShape', () => {
  it('sets the base shape and drops keyframes when animation is off', () => {
    const animated = addMaskTransition(base, 2, 'circle');
    const next = withMaskShape(animated, 'rectangle', 3, false);
    expect(next.shape).toBe('rectangle');
    expect(next.keyframes).toBeUndefined();
    expect(next.borderWidth).toBe(2);
  });

  it('adds a morph at the playhead when animation is on', () => {
    const next = withMaskShape(base, 'circle', 4.2, true, 0.6);
    const frame = maskTransitions(next)[0];
    expect(frame).toMatchObject({ time: 4.2, shape: 'circle', duration: 0.6 });
    expect(next.shape).toBe('rounded');
  });
});

describe('transition helpers', () => {
  it('applies a duration to every morph and clamps it', () => {
    const mask = addMaskTransition(addMaskTransition(base, 1, 'circle'), 5, 'full');
    expect(maskTransitions(setMaskTransitionDuration(mask, 0.9))[0]?.duration).toBe(0.9);
    expect(maskTransitions(setMaskTransitionDuration(mask, 0))[0]?.duration).toBe(
      MIN_MASK_TRANSITION,
    );
    expect(maskTransitionDuration(mask)).toBe(DEFAULT_MASK_TRANSITION);
  });

  it('removes one morph and keeps the rest', () => {
    const mask = addMaskTransition(addMaskTransition(base, 1, 'circle'), 5, 'full');
    const next = removeMaskTransition(mask, 1);
    expect(maskTransitions(next).map((frame) => frame.shape)).toEqual(['full']);
    expect(next.shape).toBe('rounded');
  });

  it('clears every morph and freezes the visible shape', () => {
    const mask = addMaskTransition(addMaskTransition(base, 1, 'circle'), 5, 'full');
    const next = clearMaskTransitions(mask, 2);
    expect(next.keyframes).toBeUndefined();
    expect(next.shape).toBe('circle');
  });
});
