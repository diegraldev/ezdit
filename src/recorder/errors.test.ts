import { describe, expect, it } from 'vitest';
import { describeCaptureError, deviceErrorMessage } from './errors';

describe('describeCaptureError', () => {
  it('turns a denied picker into an actionable message', () => {
    const result = describeCaptureError({ name: 'NotAllowedError' });
    expect(result.code).toBe('permission-denied');
    expect(result.message).toMatch(/cancelled or blocked/);
  });

  it('maps busy sources and missing devices', () => {
    expect(describeCaptureError({ name: 'NotReadableError' }).code).toBe('device-busy');
    expect(describeCaptureError({ name: 'NotFoundError' }).code).toBe('no-source');
    expect(describeCaptureError({ name: 'OverconstrainedError' }).code).toBe('capture-failed');
  });

  it('keeps unknown error details but prefixes the fallback', () => {
    const result = describeCaptureError(new Error('Kernel exploded'), 'Capture failed.');
    expect(result.code).toBe('unknown');
    expect(result.message).toBe('Capture failed. Kernel exploded');
  });

  it('handles non-error values', () => {
    expect(describeCaptureError(undefined).code).toBe('unknown');
  });
});

describe('deviceErrorMessage', () => {
  it('names the device and the likely fix', () => {
    expect(deviceErrorMessage('camera', { name: 'NotAllowedError' })).toMatch(/camera is blocked/);
    expect(deviceErrorMessage('microphone', { name: 'NotFoundError' })).toMatch(/No microphone/);
    expect(deviceErrorMessage('camera', { name: 'NotReadableError' })).toMatch(/in use/);
  });
});
