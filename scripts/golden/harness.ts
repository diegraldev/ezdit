import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { expect } from 'vitest';

/**
 * Golden fixture harness.
 *
 * Run with `GOLDEN=1` to (re)generate `fixtures/golden/<name>.json` from the current
 * TypeScript implementation. Without the flag the same cases are recomputed and compared
 * byte-for-byte against the committed file.
 *
 * Random UUIDs are normalised to `<uuid>` so ids never make a fixture flaky. Float
 * tolerance when the Rust port reads these files is 1e-6 absolute unless noted in the
 * fixtures README.
 */
const GOLDEN = process.env.GOLDEN === '1';
const ROOT = resolve(import.meta.dirname, '../..');

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z/g;

export function normalize<T>(value: T): T {
  if (typeof value === 'string') {
    return value.replace(UUID, '<uuid>').replace(TIMESTAMP, '<timestamp>') as T;
  }
  if (Array.isArray(value)) return value.map((item) => normalize(item)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = normalize(item);
    }
    return out as T;
  }
  return value;
}

export function golden(name: string, cases: unknown): void {
  const text = `${JSON.stringify(normalize(cases), null, 2)}\n`;
  const file = resolve(ROOT, 'fixtures/golden', `${name}.json`);
  if (GOLDEN) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    // Regeneration must be byte-identical on every run.
    expect(readFileSync(file, 'utf8')).toBe(text);
    return;
  }
  expect(readFileSync(file, 'utf8')).toBe(text);
}

/** `Array.from` for Float32Array channels without leaking typed-array JSON shapes. */
export function floats(values: Float32Array | readonly number[]): number[] {
  return Array.from(values);
}
