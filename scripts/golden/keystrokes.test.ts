import { describe, test } from 'vitest';
import type { KeystrokeChip } from '@/engine/autoedit/types';
import {
  activeKeystrokes,
  DEFAULT_KEYSTROKE_OPACITY,
  DEFAULT_KEYSTROKE_THEME,
  displayKeystrokeText,
  KEYSTROKE_FONT_STACK,
  KEYSTROKE_REFERENCE_WIDTH,
  type KeystrokeChipLayout,
  keystrokeFont,
  keystrokesOpacityAt,
  layoutKeystrokeChips,
  resolveKeystrokeStyle,
} from '@/engine/keystrokes';
import type { KeystrokeOverlayStyle } from '@/state/schema';
import { NO_MODS } from './fixtures';
import { golden } from './harness';

function chip(
  id: string,
  start: number,
  end: number,
  text: string,
  overrides: Partial<KeystrokeChip> = {},
): KeystrokeChip {
  return {
    id,
    start,
    end,
    text,
    kind: 'shortcut',
    keys: [text],
    modifiers: { ...NO_MODS },
    keyCount: 1,
    ...overrides,
  };
}

const style: KeystrokeOverlayStyle = {
  enabled: true,
  position: 'bottom-left',
  size: 30,
  opacity: 0.92,
};

const chips = [
  chip('a', 1, 2, 'Ctrl+P'),
  chip('b', 2, 3.5, 'hello'),
  chip('c', 3, 4, 'Enter', { kind: 'named', keys: ['Enter'] }),
  chip('d', 4, 5, '⌘⇧P'),
];

/** Deterministic measure: 0.62em per character, the layout's own padding ratio. */
function measureFor(fontSize: number) {
  return (text: string) => text.length * fontSize * 0.62;
}

function summary(layout: KeystrokeChipLayout[]) {
  return layout.map((item) => ({
    id: item.block.id,
    text: item.text,
    x: item.x,
    y: item.y,
    width: item.width,
    height: item.height,
    fontSize: item.fontSize,
    paddingX: item.paddingX,
    paddingY: item.paddingY,
    radius: item.radius,
  }));
}

describe('engine/keystrokes golden', () => {
  test('style and text helpers', () => {
    golden('keystrokes', [
      {
        name: 'style',
        input: { referenceWidth: KEYSTROKE_REFERENCE_WIDTH },
        output: {
          defaults: resolveKeystrokeStyle(undefined),
          custom: resolveKeystrokeStyle(
            { ...style, position: 'top-right', size: 48, opacity: 0.5 },
            1920,
          ),
          clamped: resolveKeystrokeStyle({ ...style, size: 1, opacity: 2 }, 1920),
          scaled: resolveKeystrokeStyle({ ...style, size: 30, opacity: 0.9 }, 3840),
          font: keystrokeFont(resolveKeystrokeStyle(style, 1920)),
          fontStack: KEYSTROKE_FONT_STACK,
          theme: DEFAULT_KEYSTROKE_THEME,
          defaultOpacity: DEFAULT_KEYSTROKE_OPACITY,
        },
      },
      {
        name: 'display',
        input: { texts: ['⌘K', '⌘⇧P', 'Ctrl+P', 'hello', '⌘ K', '', '⏎'] },
        output: ['⌘K', '⌘⇧P', 'Ctrl+P', 'hello', '⌘ K', '', '⏎'].map(displayKeystrokeText),
      },
      {
        name: 'active',
        input: { times: [0.99, 1, 1.5, 2, 3.99, 4] },
        output: [0.99, 1, 1.5, 2, 3.99, 4].map((time) =>
          activeKeystrokes(chips, time).map((item) => item.id),
        ),
      },
      {
        name: 'opacity',
        input: { fade: 0.08, times: [0.99, 1, 1.04, 1.08, 1.5, 1.96, 2] },
        output: [0.99, 1, 1.04, 1.08, 1.5, 1.96, 2].map((time) =>
          keystrokesOpacityAt(chips, time, 0.08),
        ),
      },
    ]);
  });

  test('layout', () => {
    const resolved = resolveKeystrokeStyle(style, 1920);
    const bottom = layoutKeystrokeChips(chips, resolved, {
      canvasWidth: 1920,
      canvasHeight: 1080,
      measureText: measureFor(resolved.size),
    });
    const topRight = layoutKeystrokeChips(
      chips,
      resolveKeystrokeStyle({ ...style, position: 'top-right' }, 1920),
      {
        canvasWidth: 1920,
        canvasHeight: 1080,
        maxChips: 2,
        measureText: measureFor(30),
      },
    );
    const centred = layoutKeystrokeChips(
      chips.slice(0, 2),
      resolveKeystrokeStyle({ ...style, position: 'bottom-center' }, 960),
      {
        canvasWidth: 960,
        canvasHeight: 540,
        measureText: measureFor(15),
      },
    );
    const truncated = layoutKeystrokeChips(
      [chip('long', 1, 2, 'this is a very long keystroke label that must be truncated')],
      resolveKeystrokeStyle({ ...style, size: 30 }, 640),
      {
        canvasWidth: 640,
        canvasHeight: 360,
        measureText: measureFor(10),
      },
    );
    golden('keystrokes-layout', [
      {
        name: 'bottom-left',
        input: { canvas: [1920, 1080], position: 'bottom-left', maxChips: 3 },
        output: summary(bottom),
      },
      {
        name: 'top-right',
        input: { canvas: [1920, 1080], position: 'top-right', maxChips: 2 },
        output: summary(topRight),
      },
      {
        name: 'bottom-center-scaled',
        input: { canvas: [960, 540], position: 'bottom-center' },
        output: summary(centred),
      },
      {
        name: 'truncated',
        input: { canvas: [640, 360], position: 'bottom-left', label: 'long' },
        output: summary(truncated),
      },
    ]);
  });
});
