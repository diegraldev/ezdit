/**
 * Resolve the telemetry track stored next to a screen recording.
 *
 * A clip points at its media file through `mediaId`; the storage record for that file carries the
 * `telemetryId` written by the recorder; the JSON blob at that id is the canonical
 * `TelemetryTrack`. This module keeps the async lookup injectable so preview, export and the
 * inspector can share it without IndexedDB or OPFS in tests.
 */

import type {
  CursorShape,
  KeyModifiers,
  MouseButton,
  TelemetryEvent,
  TelemetryRect,
  TelemetrySource,
  TelemetryTrack,
} from '@/engine/telemetry/types';
import { findClip, type Project } from '@/state/schema';
import { getMediaAsset, getMediaBlob } from './media';

export interface TelemetryAssetRecord {
  telemetryId?: string;
}

export interface TelemetryLookup {
  getAsset: (mediaId: string) => Promise<TelemetryAssetRecord | null>;
  getBlob: (id: string) => Promise<Blob | null>;
}

export const storageTelemetryLookup: TelemetryLookup = {
  getAsset: getMediaAsset,
  getBlob: getMediaBlob,
};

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

function bool(value: unknown): boolean | null {
  return typeof value === 'boolean' ? value : null;
}

function mouseButton(value: unknown): MouseButton | null {
  return value === 'left' || value === 'right' || value === 'middle' ? value : null;
}

function cursorShape(value: unknown): CursorShape | null {
  switch (value) {
    case 'arrow':
    case 'pointer':
    case 'text':
    case 'grab':
    case 'grabbing':
    case 'crosshair':
    case 'other':
      return value;
    default:
      return null;
  }
}

function modifiers(value: unknown): KeyModifiers | null {
  const input = record(value);
  if (!input) return null;
  const ctrl = bool(input.ctrl);
  const shift = bool(input.shift);
  const alt = bool(input.alt);
  const meta = bool(input.meta);
  if (ctrl === null || shift === null || alt === null || meta === null) return null;
  return { ctrl, shift, alt, meta };
}

function time(input: Record<string, unknown>): number | null {
  const value = finite(input.t);
  return value !== null && value >= 0 ? value : null;
}

function point(
  input: Record<string, unknown>,
  t: number,
): { t: number; x: number; y: number } | null {
  const x = finite(input.x);
  const y = finite(input.y);
  return x === null || y === null ? null : { t, x, y };
}

function parseEvent(value: unknown): TelemetryEvent | null {
  const input = record(value);
  if (!input) return null;
  const kind = text(input.kind, 16);
  const t = time(input);
  if (!kind || t === null) return null;

  switch (kind) {
    case 'move': {
      const position = point(input, t);
      return position ? { kind: 'move', ...position } : null;
    }
    case 'down':
    case 'up': {
      const button = mouseButton(input.button);
      const position = point(input, t);
      return button && position ? { kind, ...position, button } : null;
    }
    case 'wheel': {
      const position = point(input, t);
      const dx = finite(input.dx);
      const dy = finite(input.dy);
      return position && dx !== null && dy !== null ? { kind: 'wheel', ...position, dx, dy } : null;
    }
    case 'key': {
      const key = text(input.key, 32);
      const code = text(input.code, 32);
      const mods = modifiers(input.modifiers);
      const down = bool(input.down);
      return key !== null && code !== null && mods && down !== null
        ? { kind: 'key', t, key, code, modifiers: mods, down }
        : null;
    }
    case 'cursor': {
      const shape = cursorShape(input.shape);
      return shape ? { kind: 'cursor', t, shape } : null;
    }
    default:
      return null;
  }
}

function parseRect(value: unknown): TelemetryRect | null {
  const input = record(value);
  if (!input) return null;
  const t = time(input);
  const x = finite(input.x);
  const y = finite(input.y);
  const w = finite(input.w);
  const h = finite(input.h);
  return t !== null && x !== null && y !== null && w !== null && h !== null
    ? { t, x, y, w, h }
    : null;
}

function parseSource(value: unknown): TelemetrySource | null {
  return value === 'companion' || value === 'tab' || value === 'vision' ? value : null;
}

/**
 * Validate and normalize a stored telemetry JSON payload. Unknown events are dropped instead of
 * leaking malformed values into the planners; a missing or incompatible top-level shape returns
 * `null`.
 */
export function parseTelemetryTrack(value: unknown): TelemetryTrack | null {
  const input = record(value);
  if (!input) return null;
  if (input.version !== 1) return null;
  const source = parseSource(input.source);
  const width = finite(input.width);
  const height = finite(input.height);
  if (!source || width === null || height === null || width <= 0 || height <= 0) return null;
  if (!Array.isArray(input.events)) return null;

  const events: TelemetryEvent[] = [];
  for (const raw of input.events) {
    const event = parseEvent(raw);
    if (event) events.push(event);
  }
  events.sort((a, b) => a.t - b.t);

  let hudRects: TelemetryRect[] | undefined;
  if (Array.isArray(input.hudRects)) {
    const parsed: TelemetryRect[] = [];
    for (const raw of input.hudRects) {
      const rect = parseRect(raw);
      if (rect) parsed.push(rect);
    }
    if (parsed.length > 0) hudRects = parsed;
  }

  return {
    version: 1,
    source,
    width,
    height,
    events,
    ...(hudRects ? { hudRects } : {}),
  };
}

/**
 * Read the telemetry track for one screen clip. Returns `null` when the clip is not a screen clip,
 * has no media id, the media record has no telemetry id, the blob is gone, or the JSON is not a
 * compatible track.
 */
export async function findTelemetryForClip(
  project: Project,
  clipId: string,
  lookup: TelemetryLookup = storageTelemetryLookup,
): Promise<TelemetryTrack | null> {
  const clip = findClip(project, clipId);
  if (!clip) return null;
  if (clip.kind !== 'screen' || !clip.mediaId) return null;

  let asset: TelemetryAssetRecord | null = null;
  try {
    asset = await lookup.getAsset(clip.mediaId);
  } catch {
    return null;
  }
  const telemetryId = asset?.telemetryId?.trim();
  if (!telemetryId) return null;

  let blob: Blob | null = null;
  try {
    blob = await lookup.getBlob(telemetryId);
  } catch {
    return null;
  }
  if (!blob) return null;

  try {
    return parseTelemetryTrack(JSON.parse(await blob.text()) as unknown);
  } catch {
    return null;
  }
}
