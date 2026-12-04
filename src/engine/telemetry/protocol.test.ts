import { describe, expect, it } from 'vitest';

import { MAX_MESSAGE_BYTES, parseCompanionMessage } from './protocol';

const hello = {
  type: 'hello',
  version: 1,
  platform: 'linux-wayland',
  absolute: false,
  relative: true,
  displays: [{ x: 0, y: 0, width: 2560, height: 1440, scale: 1 }],
  pairing_required: true,
  session: false,
};

describe('parseCompanionMessage', () => {
  it('accepts a hello with displays', () => {
    expect(parseCompanionMessage(JSON.stringify(hello))).toEqual({
      ...hello,
      displays: [{ x: 0, y: 0, width: 2560, height: 1440, scale: 1 }],
    });
  });

  it('accepts every event kind', () => {
    const events = [
      { kind: 'move', t: 1, x: 2, y: 3 },
      { kind: 'rel', t: 1, dx: -4, dy: 5 },
      { kind: 'down', t: 1, button: 'left' },
      { kind: 'up', t: 1, button: 'right', x: 2, y: 3 },
      { kind: 'wheel', t: 1, dx: 0, dy: -1, x: 0.5, y: 0.5 },
      {
        kind: 'key',
        t: 1,
        key: 'a',
        code: 'KeyA',
        modifiers: { ctrl: true, shift: false, alt: false, meta: false },
        down: true,
      },
    ];
    for (const event of events) {
      expect(parseCompanionMessage({ type: 'event', event })).toEqual({ type: 'event', event });
    }
  });

  it('rejects malformed payloads instead of trusting them', () => {
    expect(parseCompanionMessage('not json')).toBeNull();
    expect(parseCompanionMessage({ type: 'hello', version: 1 })).toBeNull();
    expect(parseCompanionMessage({ type: 'event', event: { kind: 'move', t: 1 } })).toBeNull();
    expect(
      parseCompanionMessage({ type: 'event', event: { kind: 'down', t: 1, button: 'side' } }),
    ).toBeNull();
    expect(
      parseCompanionMessage({
        type: 'event',
        event: { kind: 'key', t: 1, key: 'a', code: 'KeyA', down: true },
      }),
    ).toBeNull();
    expect(
      parseCompanionMessage({ type: 'event', event: { kind: 'rel', t: -1, dx: 1, dy: 1 } }),
    ).toBeNull();
    expect(parseCompanionMessage({ type: 'pong', id: 1, t: 2 })).toBeNull();
    expect(parseCompanionMessage({ type: 'unknown' })).toBeNull();
    expect(parseCompanionMessage('x'.repeat(MAX_MESSAGE_BYTES + 1))).toBeNull();
  });

  it('parses pairing, pong and session acknowledgements', () => {
    expect(parseCompanionMessage({ type: 'paired', ok: false, error: 'bad token' })).toEqual({
      type: 'paired',
      ok: false,
      error: 'bad token',
    });
    expect(parseCompanionMessage({ type: 'pong', id: 3, t: 9.5, echo: 1.25 })).toEqual({
      type: 'pong',
      id: 3,
      t: 9.5,
      echo: 1.25,
    });
    expect(parseCompanionMessage({ type: 'session', active: true })).toEqual({
      type: 'session',
      active: true,
    });
    expect(parseCompanionMessage({ type: 'error', message: 'nope' })).toEqual({
      type: 'error',
      message: 'nope',
    });
  });
});
