/**
 * Click / typing sound effects, planned from the frozen telemetry contract.
 *
 * The planner is pure data in, pure data out: the editor maps the hits onto the
 * timeline, the audio engine plays ordinary audio clips. Nothing here touches
 * the DOM, React or a decoder, so preview and export use the same plan.
 *
 * Clicks are debounced per button press; printable keys merge into typing
 * bursts that one bed clip can cover. The bundled beds live in
 * `public/sounds` and are documented in `public/sounds/README.md`.
 */

import type { MouseButton, TelemetryTrack } from '../telemetry/types';

/** Deterministic media ids for the bundled beds (see `public/sounds/README.md`). */
export const SFX_CLICK_ASSET_ID = 'sfx-click';
export const SFX_TYPING_ASSET_ID = 'sfx-typing';
/** Playable length of the bundled click, seconds. */
export const SFX_CLICK_SECONDS = 0.07;
/** Playable length of the bundled typing bed, seconds. */
export const SFX_TYPING_BED_SECONDS = 2.6;

export interface ClickSfxHit {
  /** Source seconds (recording time). */
  t: number;
  button: MouseButton;
  /** 0..1, right/middle clicks are slightly quieter than the primary button. */
  gain: number;
}

export interface TypingSfxBurst {
  /** Source seconds. */
  start: number;
  /** Source seconds; includes a short tail so the last key has room. */
  end: number;
  keyCount: number;
  /**
   * Offset into the typing bed, seconds. Varies per burst so repeated bursts do
   * not sound identical; `0` when the burst is longer than the bed.
   */
  sourceIn: number;
  /** 0..1. */
  gain: number;
}

export interface SfxPlan {
  clicks: ClickSfxHit[];
  bursts: TypingSfxBurst[];
}

export interface SfxPlanOptions {
  /** Minimum gap between two clicks, seconds. Defaults to 0.09 (debounces double-fires). */
  clickMinGap?: number;
  /** Keys closer than this merge into one burst, seconds. Defaults to 1.2. */
  typingMergeGap?: number;
  /** Bursts with fewer keys are dropped; a lone stray key is noise. Defaults to 2. */
  typingMinKeys?: number;
  /** Longest burst before it splits, seconds. Defaults to 8. */
  typingMaxDuration?: number;
  /** Shortest burst length, seconds. Defaults to 0.3. */
  typingMinDuration?: number;
  /** Tail added after the last key, seconds. Defaults to 0.18. */
  typingTail?: number;
  /** Hard caps so a wild telemetry file cannot create thousands of clips. */
  maxClicks?: number;
  maxBursts?: number;
  /** Master gains, 0..1. */
  clickGain?: number;
  typingGain?: number;
}

const MODIFIER_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'Meta',
  'AltGraph',
  'CapsLock',
  'Fn',
  'FnLock',
  'Hyper',
  'Super',
  'OS',
]);

/** Keys that should not make a typing sound (pure modifiers and IME noise). */
export function isTypingSoundKey(key: string): boolean {
  if (key.length === 0 || key === 'Dead' || key === 'Unidentified') return false;
  return !MODIFIER_KEYS.has(key);
}

const BUTTON_GAIN: Record<MouseButton, number> = {
  left: 1,
  right: 0.8,
  middle: 0.85,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Stable 0..1 hash of a time, used to vary the typing bed offset. */
function offsetHash(time: number): number {
  const scaled = Math.floor(time * 1000) >>> 0;
  let value = (scaled ^ 0x9e3779b9) >>> 0;
  value = Math.imul(value ^ (value >>> 16), 0x21f0aaad) >>> 0;
  value = Math.imul(value ^ (value >>> 15), 0x735a2d97) >>> 0;
  return ((value ^ (value >>> 15)) >>> 0) / 0x1_0000_0000;
}

/**
 * Plan click and typing SFX from telemetry.
 *
 * Mouse: one hit per `down` event; a second press of the same button inside
 * `clickMinGap` is treated as a double-fire and dropped. Keyboard: any
 * non-modifier key-down counts as a keystroke; consecutive keys within
 * `typingMergeGap` and `typingMaxDuration` become one burst.
 */
export function planSfx(track: TelemetryTrack, options: SfxPlanOptions = {}): SfxPlan {
  const clickMinGap = Math.max(0.01, options.clickMinGap ?? 0.09);
  const typingMergeGap = Math.max(0.05, options.typingMergeGap ?? 1.2);
  const typingMinKeys = Math.max(1, Math.floor(options.typingMinKeys ?? 2));
  const typingMaxDuration = Math.max(0.2, options.typingMaxDuration ?? 8);
  const typingMinDuration = Math.max(0.05, options.typingMinDuration ?? 0.3);
  const typingTail = Math.max(0, options.typingTail ?? 0.18);
  const maxClicks = Math.max(0, Math.floor(options.maxClicks ?? 400));
  const maxBursts = Math.max(0, Math.floor(options.maxBursts ?? 160));
  const clickGain = clamp(options.clickGain ?? 1, 0, 1);
  const typingGain = clamp(options.typingGain ?? 0.6, 0, 1);

  const clicks: ClickSfxHit[] = [];
  const bursts: TypingSfxBurst[] = [];

  let lastClickTime = Number.NEGATIVE_INFINITY;
  let draftStart = 0;
  let draftLast = 0;
  let draftKeys = 0;

  const flush = (): void => {
    if (draftKeys >= typingMinKeys) {
      const rawEnd = draftLast + typingTail;
      const start = Math.max(0, draftStart);
      const end = Math.max(start + typingMinDuration, rawEnd);
      const duration = end - start;
      const room = Math.max(0, SFX_TYPING_BED_SECONDS - Math.min(duration, SFX_TYPING_BED_SECONDS));
      bursts.push({
        start,
        end,
        keyCount: draftKeys,
        sourceIn: duration >= SFX_TYPING_BED_SECONDS ? 0 : offsetHash(start) * room,
        gain: typingGain,
      });
    }
    draftKeys = 0;
  };

  for (const event of track.events) {
    if (!Number.isFinite(event.t) || event.t < 0) continue;

    if (event.kind === 'down') {
      if (event.t - lastClickTime < clickMinGap) continue;
      lastClickTime = event.t;
      if (clicks.length >= maxClicks) continue;
      clicks.push({
        t: event.t,
        button: event.button,
        gain: clickGain * (BUTTON_GAIN[event.button] ?? 1),
      });
      continue;
    }

    if (event.kind !== 'key' || !event.down) continue;
    if (!isTypingSoundKey(event.key)) continue;
    // Shortcuts are navigation, not typing; their click is covered by the key press itself.
    if (event.modifiers.ctrl || event.modifiers.meta || event.modifiers.alt) continue;

    if (draftKeys > 0) {
      const gap = event.t - draftLast;
      const span = event.t - draftStart;
      if (gap > typingMergeGap || span > typingMaxDuration) flush();
    }
    if (draftKeys === 0) draftStart = event.t;
    draftKeys += 1;
    draftLast = event.t;
  }
  flush();

  clicks.sort((a, b) => a.t - b.t);
  const limitedBursts =
    bursts.length > maxBursts
      ? [...bursts].sort((a, b) => a.start - b.start).slice(0, maxBursts)
      : bursts;
  return { clicks, bursts: limitedBursts };
}

/** Map source seconds onto the timeline through a placed clip's window. */
export function sourceTimeToTimeline(
  sourceTime: number,
  clip: { start: number; sourceIn: number; duration: number },
): number {
  return clip.start - clip.sourceIn + sourceTime;
}

/** Whether a source interval intersects the visible window of a placed clip. */
export function sourceIntervalVisible(
  start: number,
  duration: number,
  clip: { start: number; sourceIn: number; duration: number },
): boolean {
  const timelineStart = sourceTimeToTimeline(start, clip);
  return timelineStart + duration > clip.start && timelineStart < clip.start + clip.duration;
}
