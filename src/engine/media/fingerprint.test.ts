import { describe, expect, it } from 'vitest';
import { fingerprintFile } from './fingerprint';

describe('fingerprintFile', () => {
  it('is stable and normalizes whitespace', () => {
    expect(
      fingerprintFile({ name: 'My Demo.MP4', size: 1024, lastModified: 1700000000123.9 }),
    ).toBe('my_demo.mp4:1024:1700000000123');
  });

  it('changes when the file changes', () => {
    const base = { name: 'a.mp4', size: 1, lastModified: 1 };
    expect(fingerprintFile(base)).not.toBe(fingerprintFile({ ...base, size: 2 }));
    expect(fingerprintFile(base)).not.toBe(fingerprintFile({ ...base, lastModified: 2 }));
    expect(fingerprintFile(base)).not.toBe(fingerprintFile({ ...base, name: 'b.mp4' }));
  });
});
