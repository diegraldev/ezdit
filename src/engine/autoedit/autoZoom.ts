export interface PointerSample {
  time: number;
  x: number;
  y: number;
  type?: 'move' | 'click';
}

export interface ZoomKeyframe {
  time: number;
  scale: number;
  /** Focus point in project pixels. */
  focusX: number;
  focusY: number;
}

export interface AutoZoomOptions {
  minScale?: number;
  maxScale?: number;
  /** Silence that ends an activity burst, in seconds. */
  idleGap?: number;
  zoomIn?: number;
  zoomOut?: number;
  holdPadding?: number;
}

interface Cluster {
  samples: PointerSample[];
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Turn raw cursor/click samples into a small set of zoom keyframes.
 * Bursts of activity become one focused zoom; clicks win over nearby movement.
 */
export function buildAutoZoom(
  samples: PointerSample[],
  options: AutoZoomOptions = {},
): ZoomKeyframe[] {
  const minScale = options.minScale ?? 1.25;
  const maxScale = options.maxScale ?? 2.4;
  const idleGap = options.idleGap ?? 1.4;
  const zoomIn = options.zoomIn ?? 0.35;
  const zoomOut = options.zoomOut ?? 0.45;
  const holdPadding = options.holdPadding ?? 0.25;

  const valid = samples
    .filter(
      (sample) =>
        Number.isFinite(sample.time) && Number.isFinite(sample.x) && Number.isFinite(sample.y),
    )
    .sort((a, b) => a.time - b.time);

  if (valid.length === 0) return [];

  const clusters: Cluster[] = [];
  for (const sample of valid) {
    const current = clusters.at(-1);
    const last = current?.samples.at(-1);
    if (!current || !last || sample.time - last.time > idleGap) {
      clusters.push({ samples: [sample] });
    } else {
      current.samples.push(sample);
    }
  }

  const keyframes: ZoomKeyframe[] = [];
  for (const cluster of clusters) {
    const clicks = cluster.samples.filter((sample) => sample.type === 'click');
    const focusSamples = clicks.length > 0 ? clicks : cluster.samples;
    const focusX =
      focusSamples.reduce((total, sample) => total + sample.x, 0) / focusSamples.length;
    const focusY =
      focusSamples.reduce((total, sample) => total + sample.y, 0) / focusSamples.length;

    const spread = Math.max(
      ...focusSamples.map((sample) => Math.hypot(sample.x - focusX, sample.y - focusY)),
      0,
    );
    const base = maxScale - spread / 900;
    const clickBoost = clicks.length > 0 ? 0.12 : 0;
    const scale = round(clamp(base + clickBoost, minScale, maxScale));

    const first = cluster.samples[0];
    const last = cluster.samples.at(-1);
    if (!first || !last) continue;

    const inStart = Math.max(0, first.time - 0.08);
    const inEnd = inStart + zoomIn;
    const holdEnd = Math.max(inEnd + 0.12, last.time + holdPadding);
    const outEnd = holdEnd + zoomOut;

    keyframes.push(
      { time: round(inStart), scale: 1, focusX, focusY },
      { time: round(inEnd), scale, focusX, focusY },
      { time: round(holdEnd), scale, focusX, focusY },
      { time: round(outEnd), scale: 1, focusX, focusY },
    );
  }

  // Keep times strictly increasing even when two clusters nearly touch.
  for (let index = 1; index < keyframes.length; index += 1) {
    const previous = keyframes[index - 1];
    const current = keyframes[index];
    if (previous && current && current.time <= previous.time) {
      current.time = round(previous.time + 0.01);
    }
  }

  return keyframes;
}
