import { describe, expect, it } from 'vitest';
import { detectRecorderCapabilities, type RecorderEnvironment } from './capabilities';

const fullEnvironment: RecorderEnvironment = {
  secureContext: true,
  displayCapture: true,
  userMedia: true,
  mediaRecorder: true,
  documentPip: true,
  opfs: true,
};

describe('detectRecorderCapabilities', () => {
  it('reports full support without warnings', () => {
    const capabilities = detectRecorderCapabilities(fullEnvironment);
    expect(capabilities.canRecord).toBe(true);
    expect(capabilities.panel).toBe('pip');
    expect(capabilities.errors).toEqual([]);
    expect(capabilities.notices).toEqual([]);
  });

  it('blocks recording outside a secure context', () => {
    const capabilities = detectRecorderCapabilities({ ...fullEnvironment, secureContext: false });
    expect(capabilities.canRecord).toBe(false);
    expect(capabilities.errors[0]).toMatch(/HTTPS|localhost/);
  });

  it('explains missing display capture and MediaRecorder', () => {
    const capabilities = detectRecorderCapabilities({
      ...fullEnvironment,
      displayCapture: false,
      mediaRecorder: false,
    });
    expect(capabilities.canRecord).toBe(false);
    expect(capabilities.errors.join(' ')).toMatch(/Chrome/);
    expect(capabilities.errors.join(' ')).toMatch(/MediaRecorder/);
  });

  it('degrades to an in-page panel without Document PiP', () => {
    const capabilities = detectRecorderCapabilities({ ...fullEnvironment, documentPip: false });
    expect(capabilities.canRecord).toBe(true);
    expect(capabilities.panel).toBe('overlay');
    expect(capabilities.notices.join(' ')).toMatch(/floating panel stays inside/);
  });

  it('warns about memory-only storage when OPFS is missing', () => {
    const capabilities = detectRecorderCapabilities({ ...fullEnvironment, opfs: false });
    expect(capabilities.notices.join(' ')).toMatch(/memory/);
  });
});
