/**
 * Resolve every visual cursor property for one source time.
 *
 * The overlay builds the spring-smoothed path and click effects once, then samples them without
 * allocating. Pass the returned object straight in as `RenderOptions.cursor` (add the screen
 * clip id so the renderer can map the normalized telemetry through that clip's transform).
 */

import type { TelemetryTrack } from '../telemetry/types';
import type { ClickEffectOptions, CursorBlurOptions, CursorOptions, CursorPath } from './cursor';
import {
  buildClickEffects,
  buildCursorPath,
  cursorAppearanceSize,
  cursorMotionBlur,
  sampleCursor,
} from './cursor';
import { clamp, clamp01, lastIndexAtOrBefore } from './motion';
import type {
  ClickEffect,
  CursorBlur,
  CursorOverlaySample,
  CursorSample,
  CursorStyle,
} from './types';
import { CURSOR_STYLES, DEFAULT_CURSOR_STYLE } from './types';

export interface CursorOverlayOptions extends CursorOptions, ClickEffectOptions, CursorBlurOptions {
  /** Minimalist theme. Defaults to `precise`. */
  style?: CursorStyle;
  /** Multiplier of the themed sprite size. Defaults to 1. */
  size?: number;
  /** Screen clip id, forwarded to the renderer so it can map the normalized point. */
  clipId?: string;
  /** Extra opacity for the ripple, 0 disables it, 1 keeps the theme default. Defaults to 1. */
  ripple?: number;
}

const DEFAULT_SAMPLE: CursorOverlaySample = {
  x: 0,
  y: 0,
  visible: false,
  opacity: 0,
  style: DEFAULT_CURSOR_STYLE,
  shape: 'arrow',
  size: 3.6,
  blurActive: false,
  blurAngle: 0,
  blurStrength: 0,
  blurLength: 0,
  rippleActive: false,
  rippleX: 0,
  rippleY: 0,
  rippleProgress: 0,
  rippleOpacity: 0,
};

function createSample(): CursorOverlaySample {
  return { ...DEFAULT_SAMPLE };
}

/** One reusable output slot for per-frame sampling; never allocate one inside a render loop. */
export function createCursorOverlaySample(): CursorOverlaySample {
  return createSample();
}

function normalizeStyle(style: CursorStyle | undefined): CursorStyle {
  return style && CURSOR_STYLES.includes(style) ? style : DEFAULT_CURSOR_STYLE;
}

/**
 * Reusable, allocation-free overlay sampler. Build it once per clip/telemetry pair; call
 * `sample(t, out)` inside the preview or export loop.
 */
export class CursorOverlay {
  readonly path: CursorPath;
  readonly clicks: ClickEffect[];
  private readonly style: CursorStyle;
  private readonly size: number;
  private readonly clipId: string | undefined;
  private readonly rippleAmount: number;
  private readonly blurOptions: CursorBlurOptions;
  private readonly cursor: CursorSample = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    speed: 0,
    visible: false,
    shape: 'arrow',
  };
  private readonly blur: CursorBlur = {
    active: false,
    angle: 0,
    length: 0,
    strength: 0,
    taps: 4,
  };

  constructor(track: TelemetryTrack, options: CursorOverlayOptions = {}) {
    this.path = buildCursorPath(track, options);
    this.clicks = buildClickEffects(track, options);
    this.style = normalizeStyle(options.style);
    this.size = clamp(options.size ?? 1, 0.2, 4);
    this.clipId = options.clipId;
    this.rippleAmount = clamp01(options.ripple ?? 1);
    this.blurOptions = {
      threshold: options.threshold,
      exposure: options.exposure,
      taps: options.taps,
    };
  }

  private clickAt(t: number): ClickEffect | null {
    const index = lastIndexAtOrBefore(this.clicks, t, (effect) => effect.t);
    if (index < 0) return null;
    const effect = this.clicks[index];
    if (!effect) return null;
    if (t - effect.t > effect.ringDuration) return null;
    return effect;
  }

  /**
   * Sample at source seconds. Pass `out` in per-frame loops; without it a fresh object is
   * returned (handy in tests).
   */
  sample(t: number, out?: CursorOverlaySample): CursorOverlaySample {
    const frame = out ?? createSample();
    const cursor = sampleCursor(this.path, t, this.cursor);
    const blur = cursorMotionBlur(this.path, t, this.blurOptions, this.blur, cursor);
    const effect = this.clickAt(t);

    let squash = 1;
    let rippleProgress = 0;
    let rippleOpacity = 0;
    if (effect) {
      const elapsed = t - effect.t;
      if (elapsed < effect.squashDuration) {
        const phase = effect.squashDuration > 0 ? elapsed / effect.squashDuration : 1;
        squash = 1 - effect.squash * 0.16 * Math.sin(Math.PI * clamp01(phase));
      }
      if (elapsed >= 0) {
        rippleProgress = clamp01(elapsed / Math.max(0.01, effect.ringDuration));
        const fade = (1 - rippleProgress) ** 1.4;
        rippleOpacity = fade * 0.55 * this.rippleAmount;
      }
    }

    const appearanceSize = cursorAppearanceSize(cursor.shape, this.size);
    frame.x = cursor.x;
    frame.y = cursor.y;
    frame.clipId = this.clipId;
    frame.visible = cursor.visible;
    frame.opacity = cursor.visible ? 1 : 0;
    frame.style = this.style;
    frame.shape = cursor.shape;
    frame.size = appearanceSize * squash;
    frame.blurActive = blur.active;
    frame.blurAngle = blur.angle;
    frame.blurStrength = blur.strength;
    frame.blurLength = blur.length;
    frame.rippleActive = effect !== null && rippleOpacity > 0.001;
    frame.rippleX = effect?.x ?? cursor.x;
    frame.rippleY = effect?.y ?? cursor.y;
    frame.rippleProgress = rippleProgress;
    frame.rippleOpacity = rippleOpacity;
    return frame;
  }
}

/** Convenience constructor; build once and reuse the sampler per frame. */
export function createCursorOverlay(
  track: TelemetryTrack,
  options: CursorOverlayOptions = {},
): CursorOverlay {
  return new CursorOverlay(track, options);
}
