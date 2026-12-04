# Cursor overlay integration

![Cursor styles: precise, soft, outline and motion blur](./ui/cursor-styles-preview.png)

The cursor renderer, the auto-edit sampler and the preview/export wiring are in place; this note is
the contract between them and the inspector.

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

## Preview and export

The wiring lives in two shared pieces:

- `loadClipCursors(project)` (`src/app/cursor/loadCursors.ts`) resolves each screen clip's stored
  telemetry through `findTelemetryForClip` (`src/storage/telemetry.ts`) and builds one `ClipCursor`
  per clip. Missing telemetry simply skips that clip.
- `ProjectCursorSampler` (`src/engine/autoedit/clipCursor.ts`) maps timeline seconds to source
  seconds with `timelineToSource` and picks the top-most visible screen clip whose
  `effects.cursor` is on.

The preview hook (`useProjectCursors`) hands `sampler.sample(transport.time)` to
`RenderOptions.cursor` every frame. The exporter passes the very same sampler as
`ExportOptions.cursor`, so both agree on style, size, idle hide, smoothing, clicks and blur.
`sample()` reuses one output object, so neither render loop allocates.

`effects.cursor === false` still wins: the sampler returns `null` and `scene.cursorEnabled` stays
false, so a disabled clip never draws the overlay.

## Auto-zoom

`applyAutoZoomToProject(project, clipId, track)` now starts each click cluster 1 s before the first
click, is at full zoom on that click, and ends 1 s after the last click. Set `leadIn` / `tail` on the
options to tune it, or `minHold` to keep very short clusters at full scale longer. Generated blocks
carry `rampIn` / `rampOut`; `zoomSegmentsForClip` shortens them when a trim clamps the block, so the
envelope stays aligned with the click after `clip.start`/`sourceIn` remapping.
