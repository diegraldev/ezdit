import { Film } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { FilmstripData } from './media';
import { filmstripFrameUrl } from './media';
import { syntheticPeaks } from './timelineMath';

interface WaveformCanvasProps {
  clipId: string;
  peaks?: readonly number[];
  /** CSS pixels. */
  width: number;
  height: number;
  className?: string;
}

/** Waveform renderer: draws to an off-DOM canvas and shows the result as an image. */
export function WaveformCanvas({ clipId, peaks, width, height, className }: WaveformCanvasProps) {
  const ref = useRef<HTMLImageElement>(null);
  const data = useMemo(() => {
    if (peaks && peaks.length > 0) return peaks;
    const bars = Math.max(24, Math.min(512, Math.round(width / 2)));
    return syntheticPeaks(clipId, bars);
  }, [clipId, peaks, width]);

  useEffect(() => {
    const image = ref.current;
    if (!image) return;
    const cssWidth = Math.max(1, Math.min(4096, Math.round(width)));
    const cssHeight = Math.max(1, Math.min(256, Math.round(height)));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(cssWidth * dpr));
    canvas.height = Math.max(1, Math.round(cssHeight * dpr));
    const context = canvas.getContext('2d');
    if (!context) return;
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, cssWidth, cssHeight);

    const gradient = context.createLinearGradient(0, 0, 0, cssHeight);
    gradient.addColorStop(0, 'rgba(196,181,253,0.95)');
    gradient.addColorStop(0.5, 'rgba(167,139,250,0.75)');
    gradient.addColorStop(1, 'rgba(139,92,246,0.45)');

    const centre = cssHeight / 2;
    const barWidth = 2;
    const gap = 1;
    const step = barWidth + gap;
    const count = Math.max(1, Math.floor(cssWidth / step));
    context.fillStyle = gradient;
    for (let index = 0; index < count; index += 1) {
      const position = Math.min(data.length - 1, Math.floor((index / count) * data.length));
      const peak = data[position] ?? 0.1;
      const amplitude = Math.max(1, peak * (cssHeight * 0.44));
      context.beginPath();
      const x = index * step;
      const radius = barWidth / 2;
      const top = centre - amplitude;
      const bottom = centre + amplitude;
      context.roundRect(x, top, barWidth, bottom - top, radius);
      context.fill();
    }

    context.fillStyle = 'rgba(255,255,255,0.12)';
    context.fillRect(0, Math.round(centre), cssWidth, 1);
    image.src = canvas.toDataURL('image/png');
  }, [data, width, height]);

  return (
    <img
      ref={ref}
      alt=""
      className={className}
      style={{ width: '100%', height: '100%', display: 'block', objectFit: 'fill' }}
      draggable={false}
    />
  );
}

interface FilmstripProps {
  clipId: string;
  data?: FilmstripData;
}

const PLACEHOLDER_STYLE = {
  backgroundImage:
    'linear-gradient(105deg, rgba(16,185,129,0.22), rgba(30,41,59,0.5) 42%, rgba(14,165,233,0.16)), repeating-linear-gradient(90deg, rgba(255,255,255,0.07) 0 1px, transparent 1px 76px)',
} as const;

const PLACEHOLDER_FILM_SLOTS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

/** Thumbnails when the media engine provides them, a quiet texture otherwise. */
export function Filmstrip({ clipId, data }: FilmstripProps) {
  const frames = (data?.frames ?? []).flatMap((frame) => {
    const url = filmstripFrameUrl(frame);
    return url ? [{ time: frame.time, url }] : [];
  });
  if (frames.length > 0) {
    return (
      <div className="absolute inset-0 flex overflow-hidden opacity-85" aria-hidden="true">
        {frames.map((frame) => (
          <div
            key={`${clipId}:${frame.time}:${frame.url}`}
            className="relative h-full min-w-0 flex-1 overflow-hidden border-r border-black/25 last:border-r-0"
          >
            <img
              src={frame.url}
              alt=""
              draggable={false}
              className="pointer-events-none h-full w-full object-cover"
              loading="lazy"
            />
          </div>
        ))}
      </div>
    );
  }
  return (
    <div className="absolute inset-0 opacity-70" style={PLACEHOLDER_STYLE} aria-hidden="true">
      <div className="flex h-full items-center justify-end gap-8 overflow-hidden px-3">
        {PLACEHOLDER_FILM_SLOTS.map((slot) => (
          <Film key={slot} className="size-4 shrink-0 text-white/10" strokeWidth={1.5} />
        ))}
      </div>
    </div>
  );
}
