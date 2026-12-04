import { describe, expect, it } from 'vitest';
import { describeMicError, formatRecordingTime, pickAudioMimeType } from './voiceover';

describe('pickAudioMimeType', () => {
  it('prefers opus webm', () => {
    expect(pickAudioMimeType(() => true)).toBe('audio/webm;codecs=opus');
  });

  it('falls through to the first supported container', () => {
    expect(pickAudioMimeType((mime) => mime === 'audio/mp4')).toBe('audio/mp4');
  });

  it('returns undefined when nothing is supported', () => {
    expect(pickAudioMimeType(() => false)).toBeUndefined();
  });
});

describe('describeMicError', () => {
  it('maps permission and device failures to actionable copy', () => {
    expect(describeMicError(new DOMException('nope', 'NotAllowedError'))).toContain(
      'Allow it in the browser site settings',
    );
    expect(describeMicError(new DOMException('nope', 'NotFoundError'))).toContain(
      'No microphone was found',
    );
    expect(describeMicError(new DOMException('nope', 'NotReadableError'))).toContain(
      'busy in another app',
    );
  });

  it('falls back to the error message or a generic line', () => {
    expect(describeMicError(new Error('Device unavailable'))).toBe('Device unavailable');
    expect(describeMicError(null)).toBe('The microphone could not be started.');
  });
});

describe('formatRecordingTime', () => {
  it('formats floor seconds', () => {
    expect(formatRecordingTime(12.9)).toBe('0:12');
    expect(formatRecordingTime(65)).toBe('1:05');
    expect(formatRecordingTime(Number.NaN)).toBe('0:00');
  });
});
