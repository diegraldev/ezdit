import type { Caption, CaptionWord } from '@/state/schema';

/** Shortest caption block we allow while retiming, in seconds. */
export const MIN_CAPTION_DURATION = 0.1;
/** Longer captions are almost always a typo in a scrubbed value. */
export const MAX_CAPTION_DURATION = 120;

const EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function finite(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

function scaleWords(
  words: CaptionWord[],
  from: { start: number; end: number },
  to: { start: number; end: number },
): CaptionWord[] {
  if (words.length === 0) return [];
  const fromSpan = from.end - from.start;
  const toSpan = to.end - to.start;
  if (fromSpan <= EPSILON) {
    // Degenerate source: spread the words evenly across the new range.
    const slice = toSpan / words.length;
    return words.map((word, index) => ({
      text: word.text,
      start: to.start + slice * index,
      end: to.start + slice * (index + 1),
    }));
  }
  const ratio = toSpan / fromSpan;
  let cursor = to.start;
  return words.map((word) => {
    const start = clamp(to.start + (word.start - from.start) * ratio, cursor, to.end);
    const end = clamp(to.start + (word.end - from.start) * ratio, start, to.end);
    cursor = end;
    return { text: word.text, start, end };
  });
}

/**
 * Move and resize a caption block. Word timings stay proportional to the block so
 * the highlight keeps matching the audio; values are clamped to a sane duration.
 */
export function retimeCaption(caption: Caption, start: number, end: number): Caption {
  const nextStart = Math.max(0, finite(start, caption.start));
  const requestedEnd = finite(end, caption.end);
  const nextEnd = clamp(
    Math.max(nextStart + MIN_CAPTION_DURATION, requestedEnd),
    nextStart + MIN_CAPTION_DURATION,
    nextStart + MAX_CAPTION_DURATION,
  );

  if (Math.abs(nextStart - caption.start) < EPSILON && Math.abs(nextEnd - caption.end) < EPSILON) {
    return caption;
  }

  return {
    ...caption,
    start: nextStart,
    end: nextEnd,
    words: scaleWords(
      caption.words,
      { start: caption.start, end: caption.end },
      {
        start: nextStart,
        end: nextEnd,
      },
    ),
  };
}
