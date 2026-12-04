/** Root-mean-square of a time-domain buffer. Silence is exactly 0. */
export function rmsOf(samples: Float32Array | readonly number[]): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return Math.sqrt(sum / samples.length);
}

/**
 * Map RMS to a 0..1 visual level with a -60 dB floor. The mild power curve makes quiet speech
 * visible without pinning loud speech to the top.
 */
export function rmsToLevel(rms: number, floorDb = -60): number {
  const safe = Math.max(1e-8, Math.abs(rms));
  const db = 20 * Math.log10(safe);
  const span = Math.max(1, -floorDb);
  const normalized = Math.min(1, Math.max(0, (db - floorDb) / span));
  return normalized ** 0.7;
}

/** Decay a meter value towards zero, used between analyser frames. */
export function decayLevel(level: number, deltaSeconds: number, halfLifeSeconds = 0.12): number {
  if (level <= 0) return 0;
  const factor = 0.5 ** (Math.max(0, deltaSeconds) / Math.max(0.01, halfLifeSeconds));
  return Math.max(0, level * factor);
}
