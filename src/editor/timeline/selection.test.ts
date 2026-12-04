import { afterEach, describe, expect, it } from 'vitest';
import { timelineSelection } from './selection';

afterEach(() => {
  timelineSelection.set(null);
});

describe('timelineSelection', () => {
  it('stores the active item and notifies subscribers', () => {
    let calls = 0;
    const unsubscribe = timelineSelection.subscribe(() => {
      calls += 1;
    });
    timelineSelection.set({ type: 'zoom', id: 'zoom-1' });
    expect(timelineSelection.get()).toEqual({ type: 'zoom', id: 'zoom-1' });
    expect(calls).toBe(1);

    timelineSelection.set({ type: 'zoom', id: 'zoom-1' });
    expect(calls).toBe(1);

    timelineSelection.set({ type: 'caption', id: 'caption-1' });
    expect(calls).toBe(2);
    unsubscribe();
    timelineSelection.set(null);
    expect(calls).toBe(2);
    expect(timelineSelection.get()).toBeNull();
  });
});
