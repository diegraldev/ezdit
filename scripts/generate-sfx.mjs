#!/usr/bin/env node
/**
 * Generate the bundled click / typing SFX.
 *
 * These files are synthesised from noise and sine partials so ezdit ships no
 * third-party samples. Output is mono 16-bit PCM at 22.05 kHz, small enough to
 * keep in the repo and served from `public/sounds` (same origin, COEP-safe).
 *
 * Usage: node scripts/generate-sfx.mjs
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE_RATE = 22_050;
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'sounds');

/** Deterministic PRNG so regenerating the files produces identical bytes. */
function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function encodeWav(samples) {
  const dataBytes = samples.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(SAMPLE_RATE, 24);
  buffer.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);
  for (let index = 0; index < samples.length; index += 1) {
    const value = Math.max(-1, Math.min(1, samples[index] ?? 0));
    buffer.writeInt16LE(Math.round(value * 32_767), 44 + index * 2);
  }
  return buffer;
}

/** One short mechanical tick: filtered noise plus a resonant body. */
function tick(out, startSample, gain, random, bodyHz = 2100) {
  const length = Math.round(SAMPLE_RATE * 0.045);
  let low = 0;
  for (let index = 0; index < length; index += 1) {
    const target = startSample + index;
    if (target >= out.length) break;
    const t = index / SAMPLE_RATE;
    const attack = Math.min(1, t / 0.0015);
    const decay = Math.exp(-t * 150);
    const noise = random() * 2 - 1;
    // One-pole low pass keeps the noise from hissing at 22 kHz.
    low += (noise - low) * 0.55;
    const body = Math.sin(2 * Math.PI * bodyHz * t) * Math.exp(-t * 220);
    out[target] += (low * 0.7 + body * 0.45) * attack * decay * gain;
  }
}

function click() {
  const length = Math.round(SAMPLE_RATE * 0.07);
  const out = new Float32Array(length);
  const random = createRandom(0x5eed);
  tick(out, 0, 0.8, random, 2350);
  tick(out, Math.round(SAMPLE_RATE * 0.011), 0.35, random, 1500);
  return out;
}

function typing() {
  const duration = 2.6;
  const length = Math.round(SAMPLE_RATE * duration);
  const out = new Float32Array(length);
  const random = createRandom(0xc0ffee);
  let cursor = 0.02;
  // Irregular, moderately quick typing so an arbitrary window sounds natural.
  while (cursor < duration - 0.08) {
    const gain = 0.32 + random() * 0.2;
    const body = 1700 + random() * 1100;
    tick(out, Math.round(cursor * SAMPLE_RATE), gain, random, body);
    cursor += 0.055 + random() * 0.11;
  }
  return out;
}

mkdirSync(OUT_DIR, { recursive: true });
const files = [
  ['click.wav', click()],
  ['typing.wav', typing()],
];
for (const [name, samples] of files) {
  const wav = encodeWav(samples);
  writeFileSync(join(OUT_DIR, name), wav);
  console.log(`${name}: ${wav.length} bytes`);
}
