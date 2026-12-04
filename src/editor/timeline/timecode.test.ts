import { describe, expect, it } from 'vitest';
import { formatDuration, formatRulerTime, formatTimecode } from './timecode';

describe('formatTimecode', () => {
  it('renders HH:MM:SS:FF at the project frame rate', () => {
    expect(formatTimecode(0, 60)).toBe('00:00:00:00');
    expect(formatTimecode(14.4, 60)).toBe('00:00:14:24');
    expect(formatTimecode(75, 30)).toBe('00:01:15:00');
    expect(formatTimecode(3761, 60)).toBe('01:02:41:00');
  });

  it('floors to the current frame and never shows negative time', () => {
    expect(formatTimecode(1.999, 60)).toBe('00:00:01:59');
    expect(formatTimecode(-3, 60)).toBe('00:00:00:00');
    expect(formatTimecode(Number.NaN, 60)).toBe('00:00:00:00');
  });

  it('falls back to 60 fps for non-positive or invalid rates', () => {
    expect(formatTimecode(1, 0)).toBe('00:00:01:00');
    expect(formatTimecode(1, Number.NaN)).toBe('00:00:01:00');
  });

  it('keeps the legacy boolean form working for older callers', () => {
    expect(formatTimecode(14.4, true)).toBe('00:00:14:24');
    expect(formatTimecode(14.4)).toBe('00:00:14:24');
  });
});

describe('formatRulerTime', () => {
  it('keeps M:SS and adds sub-second digits only when asked', () => {
    expect(formatRulerTime(0)).toBe('0:00');
    expect(formatRulerTime(75)).toBe('1:15');
    expect(formatRulerTime(75.42, 1)).toBe('1:15.4');
  });
});

describe('formatDuration', () => {
  it('uses seconds below a minute and M:SS above it', () => {
    expect(formatDuration(9.44)).toBe('9.4s');
    expect(formatDuration(75)).toBe('1:15.0');
    expect(formatDuration(3600)).toBe('60:00');
  });
});
