import type { Caption, CaptionWord } from '@/state/schema';

export interface CaptionLayoutOptions {
  /** Maximum characters per rendered line. */
  maxChars?: number;
  /** Maximum lines per caption. */
  maxLines?: number;
  /** Hard limit for a caption's on-screen duration, in seconds. */
  maxDuration?: number;
  /** Captions shorter than this are extended into the following pause. */
  minDuration?: number;
  /** Pauses longer than this start a new caption. */
  maxGap?: number;
  /** Prefix for generated caption ids. */
  idPrefix?: string;
}

export const DEFAULT_CAPTION_LAYOUT: Required<CaptionLayoutOptions> = {
  maxChars: 42,
  maxLines: 2,
  maxDuration: 6,
  minDuration: 0.8,
  maxGap: 0.65,
  idPrefix: 'caption',
};

const SENTENCE_END = /[.!?…]["'”’)\]]?$/;

function isUsableWord(word: CaptionWord): boolean {
  return (
    Number.isFinite(word.start) &&
    Number.isFinite(word.end) &&
    word.end > word.start &&
    word.text.trim().length > 0
  );
}

function endsSentence(text: string): boolean {
  return SENTENCE_END.test(text.trim());
}

/** Split a group of words into lines no longer than `maxChars`. */
export function layoutLines(
  words: CaptionWord[],
  maxChars = DEFAULT_CAPTION_LAYOUT.maxChars,
  maxLines = DEFAULT_CAPTION_LAYOUT.maxLines,
): string[] {
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const text = word.text.trim();
    if (text.length === 0) continue;
    const candidate = current.length === 0 ? text : `${current} ${text}`;
    if (candidate.length <= maxChars || current.length === 0) {
      current = candidate;
      continue;
    }
    if (lines.length + 1 < maxLines) {
      lines.push(current);
      current = text;
    } else {
      // Last allowed line: keep the remaining words rather than dropping them.
      current = candidate;
    }
  }

  if (current.length > 0) lines.push(current);
  return lines;
}

/**
 * Group words into captions using three signals: a character budget, a pause
 * threshold, and sentence punctuation. Word timings are preserved for karaoke.
 */
export function groupCaptionWords(
  words: CaptionWord[],
  options: CaptionLayoutOptions = {},
): CaptionWord[][] {
  const { maxChars, maxLines, maxDuration, maxGap } = {
    ...DEFAULT_CAPTION_LAYOUT,
    ...options,
  };
  const charBudget = maxChars * maxLines;
  const sorted = words.filter(isUsableWord).sort((a, b) => a.start - b.start);
  const groups: CaptionWord[][] = [];
  let group: CaptionWord[] = [];

  for (const word of sorted) {
    if (group.length === 0) {
      group = [word];
      continue;
    }

    const previous = group[group.length - 1];
    if (!previous) {
      group.push(word);
      continue;
    }

    const gap = word.start - previous.end;
    const text = `${group.map((entry) => entry.text.trim()).join(' ')} ${word.text.trim()}`;
    const duration = word.end - (group[0]?.start ?? word.start);
    const pauseBreak = gap > maxGap;
    const punctuationBreak = endsSentence(previous.text);
    const lengthBreak = text.length > charBudget;
    const durationBreak = duration > maxDuration;

    if (pauseBreak || punctuationBreak || lengthBreak || durationBreak) {
      groups.push(group);
      group = [word];
    } else {
      group.push(word);
    }
  }

  if (group.length > 0) groups.push(group);
  return groups;
}

/**
 * Turn Whisper words into editable schema captions. Every word keeps its own
 * timing; `text` contains the line breaks the renderer should honour.
 */
export function layoutCaptions(
  words: CaptionWord[],
  options: CaptionLayoutOptions = {},
): Caption[] {
  const { maxChars, maxLines, minDuration, idPrefix } = {
    ...DEFAULT_CAPTION_LAYOUT,
    ...options,
  };
  const groups = groupCaptionWords(words, options);

  const captions = groups.map<Caption>((group, index) => {
    const first = group[0];
    const last = group[group.length - 1];
    const start = first?.start ?? 0;
    const end = last?.end ?? start;
    return {
      id: `${idPrefix}-${index}`,
      start,
      end,
      text: layoutLines(group, maxChars, maxLines).join('\n'),
      words: group,
    };
  });

  // Extend very short captions into the following pause without overlapping.
  for (let index = 0; index < captions.length; index += 1) {
    const caption = captions[index];
    const next = captions[index + 1];
    if (!caption) continue;
    const target = caption.start + minDuration;
    const limit = next ? Math.max(caption.start, next.start - 0.02) : target;
    if (caption.end < target) {
      caption.end = Math.min(target, limit) > caption.start ? Math.min(target, limit) : caption.end;
    }
  }

  return captions;
}

export const wordsToCaptions = layoutCaptions;
