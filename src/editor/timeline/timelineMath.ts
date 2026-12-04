import { formatRulerTime } from './timecode';

export const RULER_HEIGHT = 30;
export const TRACK_HEIGHT = { video: 68, audio: 48 } as const;
export const LABEL_WIDTH = 176;

export function timeToX(time: number, pixelsPerSecond: number): number {
  return Math.max(0, time * pixelsPerSecond);
}

export function xToTime(x: number, pixelsPerSecond: number): number {
  return Math.max(0, x / pixelsPerSecond);
}

export function tickInterval(pixelsPerSecond: number): number {
  if (pixelsPerSecond >= 200) return 0.5;
  if (pixelsPerSecond >= 100) return 1;
  if (pixelsPerSecond >= 50) return 2;
  return 5;
}

export interface RulerTick {
  time: number;
  major: boolean;
  label?: string;
}

export function buildTicks(duration: number, pixelsPerSecond: number): RulerTick[] {
  const step = tickInterval(pixelsPerSecond);
  const ticks: RulerTick[] = [];
  for (let time = 0; time <= duration + step; time += step) {
    const rounded = Math.round(time * 1000) / 1000;
    ticks.push({ time: rounded, major: true, label: formatRulerTime(rounded) });
  }
  return ticks;
}

export function timelineWidth(duration: number, pixelsPerSecond: number): number {
  return Math.max(timeToX(duration, pixelsPerSecond) + 240, 640);
}
