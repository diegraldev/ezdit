import type { CaptionWord } from '@/state/schema';

export interface RawTranscriptChunk {
  text: string;
  timestamp?: [number | null, number | null] | null;
}

const SPECIAL_TOKEN = /^<\|.*\|>$/;
const SOUND_TAG = /^[[(](?:blank_audio|music|applause|laughter|inaudible)[\])]$/i;

/** Drop Whisper's control tokens and annotation-only chunks. */
export function isSpeechWord(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return false;
  if (SPECIAL_TOKEN.test(trimmed)) return false;
  if (SOUND_TAG.test(trimmed)) return false;
  return true;
}

export function estimateWordDuration(text: string): number {
  const letters = text.replace(/\s+/g, '').length;
  return Math.min(1.2, Math.max(0.18, 0.08 * letters + 0.08));
}

/**
 * Convert transformers.js chunks into schema-compatible words, applying a chunk
 * offset and filling missing timestamps without losing the audio rhythm.
 */
export function normalizeWordChunks(
  chunks: RawTranscriptChunk[],
  offsetSeconds = 0,
): CaptionWord[] {
  const words: CaptionWord[] = [];
  let cursor = offsetSeconds;

  for (const chunk of chunks) {
    const text = chunk.text.trim();
    if (!isSpeechWord(text)) continue;

    const rawStart = chunk.timestamp?.[0];
    const rawEnd = chunk.timestamp?.[1];
    const start = Math.max(cursor, offsetSeconds + (rawStart ?? cursor - offsetSeconds));
    const end = Math.max(start + 0.02, offsetSeconds + (rawEnd ?? start - offsetSeconds));
    words.push({ text, start, end });
    cursor = end;
  }

  return words;
}

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
}

/**
 * Chunks overlap, so the tail of one chunk and the head of the next often contain
 * the same words. Keep the first copy when text and timing agree.
 */
export function mergeOverlapWords(
  existing: CaptionWord[],
  incoming: CaptionWord[],
  overlapStart: number,
  overlapEnd: number,
): CaptionWord[] {
  if (existing.length === 0) return incoming;
  const recent = existing.filter((word) => word.start >= overlapStart - 0.25);
  const result: CaptionWord[] = [];

  for (const word of incoming) {
    if (word.start > overlapEnd) {
      result.push(word);
      continue;
    }
    const key = normalizeText(word.text);
    const duplicate = recent.some(
      (candidate) =>
        normalizeText(candidate.text) === key && Math.abs(candidate.start - word.start) < 0.4,
    );
    if (!duplicate) result.push(word);
  }

  return result;
}

export function wordsToText(words: CaptionWord[]): string {
  return words
    .map((word) => word.text.trim())
    .filter((text) => text.length > 0)
    .join(' ');
}
