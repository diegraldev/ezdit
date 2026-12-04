/**
 * Clock alignment between the companion's monotonic clock and the browser's
 * `performance.now()` clock. Each ping gives one offset sample; the estimate is
 * the median of the low-round-trip samples, which is robust to the occasional
 * scheduler hiccup without needing a full NTP implementation.
 */

export interface ClockSample {
  /** Client time (seconds on the performance clock) when the ping was sent. */
  sentAt: number;
  /** Client time when the matching pong arrived. */
  receivedAt: number;
  /** Companion timestamp carried by the pong. */
  serverT: number;
}

export interface ClockEstimate {
  /** `serverT - localTime` in seconds. */
  offset: number;
  /** Best round-trip time seen, in seconds. */
  rtt: number;
  /** Spread of the accepted offset samples, in seconds. */
  spread: number;
  samples: number;
}

/** Median of a non-empty numeric list. Mutates a copy, never the input. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length === 0) return Number.NaN;
  if (sorted.length % 2 === 1) return sorted[middle] ?? Number.NaN;
  const low = sorted[middle - 1] ?? Number.NaN;
  const high = sorted[middle] ?? Number.NaN;
  return (low + high) / 2;
}

/**
 * Estimate the companion clock offset. Samples with a round-trip above twice
 * the median RTT (plus a small floor) are discarded, then the median offset of
 * the remainder is returned. Returns null when there is no usable sample.
 */
export function estimateClockOffset(samples: readonly ClockSample[]): ClockEstimate | null {
  const usable = samples
    .filter(
      (sample) =>
        Number.isFinite(sample.sentAt) &&
        Number.isFinite(sample.receivedAt) &&
        Number.isFinite(sample.serverT) &&
        sample.receivedAt >= sample.sentAt,
    )
    .map((sample) => {
      const rtt = sample.receivedAt - sample.sentAt;
      // The server timestamp is taken when the ping is handled, which is
      // approximated by the midpoint of the round trip.
      const offset = sample.serverT - (sample.sentAt + sample.receivedAt) / 2;
      return { rtt, offset };
    });
  if (usable.length === 0) return null;

  const medianRtt = median(usable.map((sample) => sample.rtt));
  const cutoff = Math.max(medianRtt * 2, 0.005);
  const accepted = usable.filter((sample) => sample.rtt <= cutoff);
  const kept = accepted.length > 0 ? accepted : usable;
  const offsets = kept.map((sample) => sample.offset);
  return {
    offset: median(offsets),
    rtt: Math.min(...kept.map((sample) => sample.rtt)),
    spread: Math.max(...offsets) - Math.min(...offsets),
    samples: kept.length,
  };
}

/** Map a companion timestamp to the browser's performance clock. */
export function serverToLocal(serverT: number, offset: number): number {
  return serverT - offset;
}
