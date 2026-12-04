import { describe, expect, it } from 'vitest';
import { createBlurBlock } from '@/engine/effects/blur';
import { setProjectBlurs, setProjectZooms, updateCaption } from '@/state/ops';
import { createDemoProject } from '@/state/schema';
import { createZoomSegment } from './zoomSegments';

describe('setProjectZooms', () => {
  it('replaces the Effects-lane blocks', () => {
    const project = createDemoProject();
    const segment = createZoomSegment(2);
    const next = setProjectZooms(project, [segment]);
    expect(next.zooms).toEqual([segment]);
    expect(next).not.toBe(project);
  });
});

describe('setProjectBlurs', () => {
  it('replaces the timeline redaction blocks', () => {
    const project = createDemoProject();
    const block = createBlurBlock({ id: 'b1', start: 2 });
    const next = setProjectBlurs(project, [block]);
    expect(next.blurs).toEqual([block]);
    expect(next.version).toBe(project.version);
    expect(next).not.toBe(project);
  });
});

describe('updateCaption', () => {
  const project = {
    ...createDemoProject(),
    captions: [
      {
        id: 'cap-1',
        start: 0,
        end: 2,
        text: 'Hello',
        words: [{ text: 'Hello', start: 0, end: 2 }],
      },
    ],
  };

  it('patches text and style without touching sibling captions', () => {
    const next = updateCaption(project, 'cap-1', {
      text: 'Hello there',
      style: { font: 'mono', size: 56, position: 'top', highlightWord: true },
    });
    expect(next.captions[0]).toMatchObject({
      text: 'Hello there',
      style: { font: 'mono', size: 56 },
    });
  });

  it('returns the same project for an unknown caption', () => {
    expect(updateCaption(project, 'missing', { text: 'nope' })).toBe(project);
  });
});
