import { describe, expect, it } from 'vitest';
import { StorageError, storageErrorMessage, toStorageError } from './errors';

describe('storageErrorMessage', () => {
  it('explains quota failures with an action', () => {
    const message = storageErrorMessage(new DOMException('quota', 'QuotaExceededError'));
    expect(message).toMatch(/not enough space/i);
    expect(message).toMatch(/delete a project|free up disk space/i);
  });

  it('explains blocked storage', () => {
    expect(storageErrorMessage(new DOMException('blocked', 'NotAllowedError'))).toMatch(
      /blocked local storage/i,
    );
  });

  it('explains missing media', () => {
    expect(storageErrorMessage(new DOMException('gone', 'NotFoundError'))).toMatch(
      /no longer in this browser/i,
    );
  });

  it('passes through StorageError messages', () => {
    expect(storageErrorMessage(new StorageError('Custom failure.'))).toBe('Custom failure.');
  });

  it('falls back to the error message and then a generic sentence', () => {
    expect(storageErrorMessage(new Error('Disk on fire'))).toBe('Disk on fire');
    expect(storageErrorMessage('nope')).toMatch(/saving failed/i);
  });
});

describe('toStorageError', () => {
  it('wraps unknown failures once', () => {
    const error = toStorageError(new DOMException('quota', 'QuotaExceededError'));
    expect(error).toBeInstanceOf(StorageError);
    expect(error.userMessage).toMatch(/not enough space/i);
    expect(toStorageError(error)).toBe(error);
  });
});
