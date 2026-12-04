# Cursor overlay integration

![Cursor styles: precise, soft, outline and motion blur](./ui/cursor-styles-preview.png)

The cursor renderer and the auto-edit sampler are ready; this note is the wiring contract for the
preview and export owners. It deliberately does not change `PreviewCanvas.tsx`.

## Contract

`RenderOptions.cursor` (see `src/engine/render/types.ts`) accepts a `RenderCursor`:

- `x`, `y` — hotspot in normalized **source** coordinates (`0..1`, top-left).
- `clipId` — the screen clip whose crop and placed rect the point belongs to. Omit only for
  project-canvas coordinates.
- `style` — `precise` (default), `soft` or `outline`.
- `shape` — `CursorShape` from telemetry (`arrow`, `text`, `crosshair`, …).
- `size` — sprite multiplier (`3.6` ≈ 98 px arrow at 1080p).
- `opacity`, `visible` — idle hide.
- `blurActive`, `blurAngle`, `blurStrength`, `blurLength` — velocity-gated directional blur.
- `rippleActive`, `rippleX`, `rippleY`, `rippleProgress`, `rippleOpacity` — click ripple.

`CursorOverlay.sample(t, out?)` in `src/engine/autoedit/cursorOverlay.ts` returns exactly this
shape. Build the overlay **once per clip/telemetry pair**, not per frame.

## Preview

```ts
import { CursorOverlay } from '@/engine/autoedit/cursorOverlay';

// Once, after findTelemetryForClip(clip.id) resolves:
const overlay = new CursorOverlay(track, {
  clipId: clip.id,
  style: clip.effects.cursorStyle,
  size: clip.effects.cursorSize,
  idleHide: clip.effects.cursorIdleHide,
});
const cursorOut = overlay.sample(0); // reusable scratch object

// Per frame, only while the screen clip is on screen:
const sourceTime = timeline - clip.start + clip.sourceIn;
const sample = overlay.sample(sourceTime, cursorOut);
compositor.render(project, timeline, frameSource, { ...options, cursor: sample });
```

`effects.cursor === false` is already honoured by the scene builder (`scene.cursorEnabled`), so an
inactive clip never draws the overlay even if `RenderOptions.cursor` is supplied. Add
`force: true` only for an explicit preview of a disabled cursor.

## Export

`exportProject` accepts the same data through `ExportOptions.cursor`:

```ts
let out = overlay.sample(0);
const result = await exportProject(project, {
  media,
  cursor: (time) => {
    if (!clipActiveAt(time)) return null;
    return overlay.sample(time - clip.start + clip.sourceIn, out);
  },
});
```

The export loop calls the provider once per output frame at `plan.start + index / fps`, so it stays
deterministic and matches the preview.

## Auto-zoom

`applyAutoZoomToProject(project, clipId, track)` now starts each click cluster 1 s before the first
click, is at full zoom on that click, and ends 1 s after the last click. Set `leadIn` / `tail` on the
options to tune it, or `minHold` to keep very short clusters at full scale longer. Generated blocks
carry `rampIn` / `rampOut`; `zoomSegmentsForClip` shortens them when a trim clamps the block, so the
envelope stays aligned with the click after `clip.start`/`sourceIn` remapping.
