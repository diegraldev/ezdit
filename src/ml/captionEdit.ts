import type { Caption, CaptionWord } from '@/state/schema';
import { layoutLines } from './captionLayout';

const EDIT_MAX_CHARS = 42;
const EDIT_MAX_LINES = 2;
const MERGE_MAX_LINES = 4;

function wordsFromText(text: string): string[] {
  return text
    .trim()
    .split(/\s+/u)
    .filter((word) => word.length > 0);
}

function weightOf(word: string): number {
  return Math.max(1, word.length);
}

function wordsToCaptionText(words: CaptionWord[], maxLines = EDIT_MAX_LINES): string {
  if (words.length === 0) return '';
  return layoutLines(words, EDIT_MAX_CHARS, maxLines).join('\n');
}

/**
 * Replace the caption's text and spread its existing duration across the new
 * words proportionally to word length. Caption id, start and end are preserved,
 * so an edit never moves the block on the timeline.
 */
export function editCaptionText(caption: Caption, newText: string): Caption {
  const tokens = wordsFromText(newText);
  const text = tokens.join(' ');
  const duration = Math.max(0, caption.end - caption.start);

  if (tokens.length === 0) {
    return { ...caption, text: '', words: [] };
  }

  const totalWeight = tokens.reduce((total, token) => total + weightOf(token), 0);
  const words: CaptionWord[] = [];
  let cursor = caption.start;

  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index] ?? '';
    const isLast = index === tokens.length - 1;
    const slice = isLast ? caption.end - cursor : (duration * weightOf(token)) / totalWeight;
    const end = isLast ? caption.end : Math.min(caption.end, cursor + slice);
    words.push({ text: token, start: cursor, end: Math.max(cursor, end) });
    cursor = end;
  }

  return { ...caption, text, words };
}

/**
 * Split a caption at a timeline time. The cut snaps to the first word whose
 * midpoint is after `at`, so no word is shared between the two captions.
 * Splitting outside the caption (or with a single word) is a no-op.
 */
export function splitCaption(caption: Caption, at: number): Caption[] {
  if (!Number.isFinite(at) || at <= caption.start || at >= caption.end) return [caption];

  const source =
    caption.words.length >= 2
      ? caption
      : editCaptionText(caption, caption.text || caption.words.map((word) => word.text).join(' '));
  if (source.words.length < 2) return [caption];

  const cutIndex = source.words.findIndex((word) => (word.start + word.end) / 2 >= at);
  const index = cutIndex === -1 ? source.words.length - 1 : cutIndex;
  if (index <= 0) return [caption];

  const before = source.words.slice(0, index);
  const after = source.words.slice(index);
  const boundary = after[0]?.start ?? caption.end;

  return [
    {
      id: `${caption.id}-a`,
      start: caption.start,
      end: boundary,
      text: wordsToCaptionText(before),
      words: before,
    },
    {
      id: `${caption.id}-b`,
      start: boundary,
      end: caption.end,
      text: wordsToCaptionText(after),
      words: after,
    },
  ];
}

/** Merge two adjacent captions into one block, sorted and re-laid out. */
export function mergeCaptions(first: Caption, second: Caption): Caption {
  const words = [...first.words, ...second.words].sort((a, b) => a.start - b.start);
  const start = Math.min(first.start, second.start);
  const end = Math.max(first.end, second.end);
  const fallback = [first.text, second.text]
    .map((text) => text.trim())
    .filter((text) => text.length > 0)
    .join(' ');

  return {
    id: first.id,
    start,
    end,
    text: words.length > 0 ? wordsToCaptionText(words, MERGE_MAX_LINES) : fallback,
    words,
  };
}
