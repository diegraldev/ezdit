import { describe, expect, it } from 'vitest';
import { saveStatusCopy } from './saveStatus';

describe('saveStatusCopy', () => {
  it('gives every autosave state its own word and tone', () => {
    expect(saveStatusCopy('idle')).toEqual({ label: 'Local', tone: 'faint' });
    expect(saveStatusCopy('saving')).toEqual({ label: 'Saving', tone: 'muted' });
    expect(saveStatusCopy('saved')).toEqual({ label: 'Saved', tone: 'success' });
    expect(saveStatusCopy('error')).toEqual({ label: 'Save failed', tone: 'danger' });
  });

  it('keeps the labels short enough for the 48px header', () => {
    for (const status of ['idle', 'saving', 'saved', 'error'] as const) {
      expect(saveStatusCopy(status).label.length).toBeLessThanOrEqual(12);
    }
  });
});
