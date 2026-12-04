import { describe, expect, it } from 'vitest';

import { estimateClockOffset, median, serverToLocal } from './clockSync';

const OFFSET = 1234.5;

function samples(
  count: number,
  rtt = 0.002,
): { sentAt: number; receivedAt: number; serverT: number }[] {
  return Array.from({ length: count }, (_, index) => {
    const sentAt = 10 + index * 0.05;
    return {
      sentAt,
      receivedAt: sentAt + rtt,
      serverT: sentAt + rtt / 2 + OFFSET,
    };
  });
}

describe('median', () => {
  it('handles odd and even lists', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeNaN();
  });
});

describe('estimateClockOffset', () => {
  it('recovers the true offset from loopback pings', () => {
    const estimate = estimateClockOffset(samples(7));
    expect(estimate).not.toBeNull();
    expect(estimate?.offset).toBeCloseTo(OFFSET, 3);
    expect(estimate?.samples).toBe(7);
    expect(estimate?.rtt).toBeCloseTo(0.002, 3);
  });

  it('discards a slow outlier', () => {
    const list = samples(6);
    list.push({
      sentAt: 12,
      receivedAt: 12.4,
      serverT: 12.2 + OFFSET,
    });
    const estimate = estimateClockOffset(list);
    expect(estimate?.samples).toBe(6);
    expect(estimate?.offset).toBeCloseTo(OFFSET, 3);
  });

  it('tolerates asymmetric latency within half a round trip', () => {
    const list = Array.from({ length: 5 }, (_, index) => {
      const sentAt = 20 + index;
      const receivedAt = sentAt + 0.01;
      // Server processed the ping 8 ms after it left: offset estimate is off by
      // (8 - 5) ms, which is the best a single clock exchange can achieve.
      return { sentAt, receivedAt, serverT: sentAt + 0.008 + OFFSET };
    });
    expect(estimateClockOffset(list)?.offset).toBeCloseTo(OFFSET + 0.003, 3);
  });

  it('returns null without samples', () => {
    expect(estimateClockOffset([])).toBeNull();
    expect(estimateClockOffset([{ sentAt: 2, receivedAt: 1, serverT: 3 }])).toBeNull();
  });

  it('maps server time onto the local clock', () => {
    const estimate = estimateClockOffset(samples(5));
    expect(estimate).not.toBeNull();
    if (!estimate) return;
    expect(serverToLocal(OFFSET + 42, estimate.offset)).toBeCloseTo(42, 3);
  });
});
