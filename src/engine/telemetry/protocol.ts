/**
 * Wire protocol shared with `companion/src/protocol.rs`. Kept as explicit
 * runtime validation rather than a cast: a compromised or buggy local server
 * must not be able to inject NaN timestamps into the editor.
 */

import type { MouseButton } from './types';

export interface CompanionModifiers {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
}

export interface CompanionDisplay {
  x: number;
  y: number;
  width: number;
  height: number;
  scale: number;
}

export interface CompanionHello {
  type: 'hello';
  version: number;
  platform: string;
  absolute: boolean;
  relative: boolean;
  displays: CompanionDisplay[];
  pairing_required: boolean;
  session: boolean;
}

export type CompanionEvent =
  | { kind: 'move'; t: number; x: number; y: number }
  | { kind: 'rel'; t: number; dx: number; dy: number }
  | {
      kind: 'down' | 'up';
      t: number;
      button: MouseButton;
      x?: number;
      y?: number;
    }
  | { kind: 'wheel'; t: number; dx: number; dy: number; x?: number; y?: number }
  | {
      kind: 'key';
      t: number;
      key: string;
      code: string;
      modifiers: CompanionModifiers;
      down: boolean;
    };

export type CompanionMessage =
  | CompanionHello
  | { type: 'paired'; ok: boolean; error?: string }
  | { type: 'pong'; id: number; t: number; echo: number }
  | { type: 'session'; active: boolean }
  | { type: 'event'; event: CompanionEvent }
  | { type: 'error'; message: string };

export const COMPANION_PROTOCOL_VERSION = 1;
export const MAX_MESSAGE_BYTES = 64 * 1024;

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown, maxLength = 64): string | null {
  return typeof value === 'string' && value.length <= maxLength ? value : null;
}

function boolean(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function mouseButton(value: unknown): MouseButton | null {
  return value === 'left' || value === 'right' || value === 'middle' ? value : null;
}

function modifiers(value: unknown): CompanionModifiers | null {
  const input = record(value);
  if (!input) return null;
  const ctrl = boolean(input.ctrl);
  const shift = boolean(input.shift);
  const alt = boolean(input.alt);
  const meta = boolean(input.meta);
  if (ctrl === null || shift === null || alt === null || meta === null) return null;
  return { ctrl, shift, alt, meta };
}

function optionalPoint(input: Record<string, unknown>): { x?: number; y?: number } | null {
  const hasX = input.x !== undefined;
  const hasY = input.y !== undefined;
  if (!hasX && !hasY) return {};
  if (hasX !== hasY) return null;
  const x = finite(input.x);
  const y = finite(input.y);
  if (x === null || y === null) return null;
  return { x, y };
}

function parseEvent(value: unknown): CompanionEvent | null {
  const input = record(value);
  if (!input) return null;
  const kind = text(input.kind, 16);
  const t = finite(input.t);
  if (!kind || t === null || t < 0) return null;

  switch (kind) {
    case 'move': {
      const x = finite(input.x);
      const y = finite(input.y);
      return x === null || y === null ? null : { kind, t, x, y };
    }
    case 'rel': {
      const dx = finite(input.dx);
      const dy = finite(input.dy);
      return dx === null || dy === null ? null : { kind, t, dx, dy };
    }
    case 'down':
    case 'up': {
      const button = mouseButton(input.button);
      const point = optionalPoint(input);
      if (!button || !point) return null;
      return { kind, t, button, ...point };
    }
    case 'wheel': {
      const dx = finite(input.dx);
      const dy = finite(input.dy);
      const point = optionalPoint(input);
      if (dx === null || dy === null || !point) return null;
      return { kind, t, dx, dy, ...point };
    }
    case 'key': {
      const key = text(input.key, 32);
      const code = text(input.code, 32);
      const mods = modifiers(input.modifiers);
      const down = boolean(input.down);
      if (key === null || code === null || !mods || down === null) return null;
      return { kind, t, key, code, modifiers: mods, down };
    }
    default:
      return null;
  }
}

function parseDisplay(value: unknown): CompanionDisplay | null {
  const input = record(value);
  if (!input) return null;
  const x = finite(input.x);
  const y = finite(input.y);
  const width = finite(input.width);
  const height = finite(input.height);
  const scale = finite(input.scale);
  if (x === null || y === null || width === null || height === null || scale === null) {
    return null;
  }
  if (width <= 0 || height <= 0 || scale <= 0) return null;
  return { x, y, width, height, scale };
}

function parseHello(input: Record<string, unknown>): CompanionHello | null {
  const version = finite(input.version);
  const platform = text(input.platform, 32);
  const absolute = boolean(input.absolute);
  const relative = boolean(input.relative);
  const pairingRequired = boolean(input.pairing_required);
  const session = boolean(input.session);
  if (
    version === null ||
    platform === null ||
    absolute === null ||
    relative === null ||
    pairingRequired === null ||
    session === null
  ) {
    return null;
  }
  if (!Array.isArray(input.displays)) return null;
  const displays: CompanionDisplay[] = [];
  for (const raw of input.displays) {
    const display = parseDisplay(raw);
    if (display) displays.push(display);
  }
  return {
    type: 'hello',
    version,
    platform,
    absolute,
    relative,
    displays,
    pairing_required: pairingRequired,
    session,
  };
}

/** Parse one WebSocket text frame. Returns null for anything unrecognized. */
export function parseCompanionMessage(raw: unknown): CompanionMessage | null {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    if (raw.length > MAX_MESSAGE_BYTES) return null;
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      return null;
    }
  }
  const input = record(value);
  if (!input) return null;
  const type = text(input.type, 16);

  switch (type) {
    case 'hello':
      return parseHello(input);
    case 'paired': {
      const ok = boolean(input.ok);
      if (ok === null) return null;
      const error = input.error === undefined ? undefined : text(input.error, 256);
      if (error === null) return null;
      return error === undefined ? { type, ok } : { type, ok, error };
    }
    case 'pong': {
      const id = finite(input.id);
      const t = finite(input.t);
      const echo = finite(input.echo);
      return id === null || t === null || echo === null ? null : { type, id, t, echo };
    }
    case 'session': {
      const active = boolean(input.active);
      return active === null ? null : { type, active };
    }
    case 'event': {
      const event = parseEvent(input.event);
      return event ? { type, event } : null;
    }
    case 'error': {
      const message = text(input.message, 512);
      return message === null ? null : { type, message };
    }
    default:
      return null;
  }
}
