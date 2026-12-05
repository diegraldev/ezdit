# Architecture

## System map

```
 capture ──► OPFS media ──► decode (mediabunny) ──► compositor (WebGL2) ──► preview
                                     │                     │
                                     └──► audio graph ──────┴──► export (CanvasSource → MP4)
 project state (Zustand) ──► timeline / inspector / selection overlay
```

The project is the single source of truth. Media bytes live in OPFS and are referenced by id. The
preview and the exporter both consume the same scene description, so what you see is what you get.

## Modules

| Module                | Responsibility                                        | Must not                              |
| --------------------- | ----------------------------------------------------- | ------------------------------------- |
| `src/state`           | schema, pure edit ops, store, undo history, transport | touch DOM, WebGL or media APIs        |
| `src/engine/render`   | WebGL2 programs, textures, draw calls                 | know about React or the project store |
| `src/engine/media`    | decode/seek, thumbnails, timeline↔source time         | hold whole files in memory            |
| `src/engine/audio`    | gain/fade envelopes, offline mixdown                  | render per-frame audio in React       |
| `src/engine/export`   | frame loop, codec choice, mux, progress               | read live playback state              |
| `src/engine/autoedit` | pointer → zoom keyframes, smoothing                   | depend on UI events directly          |
| `src/recorder`        | `getDisplayMedia`, Document PiP, control panel        | store media in the project            |
| `src/ml`              | segmentation and transcription adapters               | block the main render loop            |
| `src/storage`         | OPFS blobs, IndexedDB projects                        | own editing logic                     |
| `src/editor/*`        | React surfaces and interactions                       | contain codec/compositor detail       |

Allowed dependency direction: `app → editor → state/engine → storage`. Engine modules never import
React. Editor modules never import `mediabunny` directly; they call `engine/media` or
`engine/export`.

## Data model

`src/state/schema.ts` is the contract. Invariants:

- `project.tracks` is display order, top to bottom: video tracks first, then audio tracks.
- Clips inside a track are sorted by `start` and never overlap in v1.
- Every clip time is in seconds on the timeline. `sourceIn` maps to the media file.
- Video tracks only hold visual clips; audio tracks only hold audio clips.
- Unknown fields survive a round-trip (versioned migrations later).

```ts
Project {
  version, id, name, createdAt, updatedAt
  canvas: { width, height, fps }
  background: { type, from, to, angle, url?, blur }
  tracks: Track[]
  captions: Caption[]
  zooms?: ZoomSegment[]          // Effects lane; additive
  blurs?: BlurBlock[]            // Timeline redaction blocks; additive
  keystrokes?: KeystrokeChip[]   // Keys overlay lane; additive
  keystrokeStyle?: KeystrokeOverlayStyle
}

Track { id, kind: 'video' | 'audio', name, muted, locked, clips: Clip[] }

Clip {
  id, name, kind, start, duration, sourceIn, mediaId?
  transform { x, y, width, height, scale, rotation, opacity, radius }
  keyframes { scale?, x?, y? }      // Keyframe { time, value, easing }
  volume, fadeIn, fadeOut           // audio
  videoFadeIn, videoFadeOut         // fade from/to black
  muted, effects { cursor, motionBlur }
}

Caption { id, start, end, text, words: { text, start, end }[] }
```

Edits are pure functions in `src/state/ops.ts` (`splitClip`, `trimClip`, `moveClip`, `updateClip`,
`removeClip`, `addTrack`). The store wraps each in a commit that pushes the previous project onto a
100-entry undo stack. Structural sharing keeps that cheap.

## State

`src/state` owns the document and its history. It never touches the DOM, WebGL or media APIs;
dependencies flow `editor → state → storage`.

### Schema and migrations

`src/state/schema.ts` is the versioned contract (`PROJECT_VERSION`). `migrateProject(raw)` in
`src/state/migrations.ts` upgrades stored or imported JSON step by step: `PROJECT_MIGRATIONS[n]`
maps version `n` to `n + 1`, then `normalizeProject` fills defaults without dropping unknown fields
(so newer documents round-trip). Damaged JSON and versions newer than the build throw a
`ProjectLoadError` with a message that is safe to show; `migrateProjectJson(text)` adds JSON parse
handling. `createEmptyProject(name)` in `src/state/factory.ts` builds the blank document used by
"New project".

`Clip.crossfade` (optional) is the overlap in seconds between a clip and the previous clip on its
track. Crossfaded neighbours overlap by exactly that much; `clip.crossfade` is undefined or `0`
when there is no transition.

### Ops

`src/state/ops.ts` is pure and synchronous. Every function returns the original project when
nothing changes, so the store can skip a history entry.

- Properties: `setClipVolume(project, clipId, volume)`, `setClipFades(project, clipId, { fadeIn,
  fadeOut })`, `setClipTransform(project, clipId, patch)`.
  `setClipFades` writes `fadeIn`/`fadeOut` on audio clips and `videoFadeIn`/`videoFadeOut` on
  visual clips (fade from/to black).
- Timing: `splitClip` (both halves keep the source offset; fades and keyframes are clipped to
  their half), `trimClip`, `rippleDelete` (delete and close the gap on that track), `duplicateClip`
  (copy directly after the original).
- Structure: `addTrack(project, kind, position?)` (video tracks stack upward, audio downward;
  `position` is 0-based within the kind group), `moveClip` (rejects cross-kind targets and locked
  tracks), `addCrossfade(project, trackId, leftClipId, rightClipId, duration)` and
  `removeCrossfade(project, rightClipId)`.
- General: `updateClip`, `updateTrack`, `removeClip`, `sortedClips`.

Crossfades shorten the track: adding one moves the incoming clip (and later clips) earlier by the
overlap. Moving, trimming, splitting or ripple-deleting a clip drops a crossfade that no longer
matches its neighbour.

### Store and history

`useProjectStore` (Zustand) is the single document store:

- `project`, `past`, `future`, `selectedClipId`, `transaction`, `saveStatus`, `saveError`.
- Bound actions for every op above plus `renameProject`, `updateBackground`, `loadProject`,
  `undo`, `redo`, `reset`.
- Each mutating action is one commit and one undo entry (history capped at 100). A commit that
  returns the same project adds nothing.
- Continuous gestures call `beginTransaction()` once, then their normal actions, then
  `commitTransaction()`. All edits between them collapse into one undo entry. Transactions nest
  (only the outermost commits); `cancelTransaction()` restores the starting snapshot. Undo during
  a transaction cancels the gesture.
- `loadProject(project)` replaces the document and clears history, selection and transaction.
  `flushProjectAutosave()` force-writes the current document.

### Autosave and project library

`createAutosave({ save, delayMs, onStatus, describeError })` in `src/state/autosave.ts` debounces
snapshots (600 ms by default), keeps only the newest one, serialises writes so an old save cannot
overwrite a new one, and reports `saving | saved | error` without rejecting the caller. The store
wires it to `saveProject` whenever IndexedDB is available.

`src/state/library.ts` is the project-list API: `listProjects`, `createProject`, `openProject`
(loads, migrates and replaces the store), `renameProject`, `duplicateProject`, `deleteProject`
(falls back to the newest project or a blank one) and `saveCurrentProject`. Duplicating a project
shares media bytes with the source.

`src/app/projects/useProjectBoot.ts` reopens the last document on boot: the last-visited id in
`localStorage` (`ezdit.project.last`) wins, the newest library entry is the fallback, and a fresh
install seeds the sample project. If no stored document opens, the editor starts blank rather than
blocking the shell. The project breadcrumb in the header opens `ProjectMenu`, which owns rename,
new, duplicate, delete and switches; `flushProjectAutosave()` runs before every switch, and a
`pagehide` flush covers the last 600 ms.

### Storage

`src/storage` owns persistence and contains no editing logic.

- IndexedDB database `ezdit` v2 (`src/storage/db.ts`): `projects` (JSON), `thumbnails` (WebP
  blobs) and `media` (asset metadata).
- `src/storage/projects.ts`: `saveProject`, `loadProject`, `listProjects`, `renameProject`,
  `duplicateProject`, `deleteProject`, `saveThumbnail`, `loadThumbnail`.
- `src/storage/media.ts`: the OPFS-backed registry — `putMediaAsset(blob, meta)`,
  `getMediaBlob(id)`, `getMediaAsset(id)`, `listMediaAssets`, `deleteMediaAsset`,
  `createMediaWriter(id, meta)` for streaming recordings, and `mediaStorageEstimate()`.
- `src/storage/opfs.ts`: bytes live at `media/<assetId>` in the origin private file system.
  `saveMediaFile`/`readMediaFile` handle whole blobs; `createOpfsWriter` appends chunks without
  buffering the take in RAM and removes partial files on abort or failure.
- Failures are wrapped in `StorageError` using `storageErrorMessage`: quota, blocked storage,
  missing media and aborted writes each get one actionable sentence for the UI.
- Deleting a project does not delete media because assets can be shared between copies;
  reference-counted media GC is still a gap.

## Render

`src/engine/render` is a framework-free WebGL2 compositor. The same code renders the live preview
and exported frames; the only difference is the output size and whether a viewport is supplied.

### API

```ts
import { Compositor, createLeasedFrameSource, renderFrame } from '@/engine/render';
import type { FrameSource } from '@/engine/render/types';

interface FrameSource {
  getFrame(assetId: string, sourceTime: number): TexImageSource | null;
  frameKey?(assetId: string, sourceTime: number): string | number | undefined;
}

// Preview: own the compositor for the canvas lifetime.
const compositor = new Compositor(canvas); // HTMLCanvasElement | OffscreenCanvas
compositor.resize(cssWidth, cssHeight, dpr);
compositor.render(project, time, frameSource, { viewport, matteSource }); // deterministic

// Offline export/thumbnail: one cached compositor per canvas.
renderFrame(canvas, project, time, frameSource, { width, height, dpr: 1 });
```

- `render(project, t, frameSource)` is a pure function of the project, time and frames. It never reads
  wall-clock time or playback state, so export can iterate `index / fps` offline.
- `RenderOptions.cursor` draws a synthetic cursor over the composed scene, under captions and
  redaction blocks and above camera motion blur. Pass `CursorOverlay.sample(t)` from
  `engine/autoedit` plus the screen clip's `clipId`; the compositor maps the normalized telemetry
  through that clip's crop/placed rect. Styles are `precise` (graphite arrow, bone outline), `soft`
  (bone dot with a graphite halo) and `outline` (hollow bone glyph). Click ripples and
  velocity-gated directional blur are part of the same pass. `engine/render/cursorPass.ts` owns the
  SDF shader; it uploads no textures and allocates nothing per frame. See
  [`docs/CURSOR_INTEGRATION.md`](./CURSOR_INTEGRATION.md) for the preview/export wiring.
- `createLeasedFrameSource(() => provider)` adapts `FrameProvider.getFrameLease` (WS-2) to the
  synchronous `FrameSource` API: it pins the current frame, decodes at most one frame per asset at a
  time, keeps the last good frame while seeking, and reports a new `frameKey` only when a fresh lease
  lands. `createCompositeFrameSource(demo, media)` keeps the procedural demo fixtures visible while a
  real asset is missing.
- `FrameSource` is the media-engine seam: `assetId` is `clip.mediaId ?? clip.id` (or
  `background.assetId ?? background.url`). `sourceTime` is already mapped through
  `timelineToSource`. Return `null` while a frame is not ready; the last uploaded frame is reused.
  Provide `frameKey` when a source mutates in place (e.g. a canvas); otherwise a new `VideoFrame`
  object per frame is the change signal.
- `resize` takes CSS pixels plus DPR, capped at 2 by the preview and multiplied by an adaptive render
  scale (`nextRenderScale`): the preview steps down to 0.85/0.7/0.55 when average compositor work
  exceeds ~8 ms and climbs back when it stays under ~4 ms. Export creates the compositor on an
  `OffscreenCanvas` at project resolution with DPR 1 and no viewport.
- The preview fits the project with `writeFitProject` (allocation-free) and passes that viewport in.
  React never renders at 60 Hz: `PreviewCanvas` reads `transport.time` inside the single rAF loop.
- Selection/gestures (WS-6) use `findSceneLayer(scene, clipId)` or `writeClipPlacement(out, project,
  clipId, time, options, builder)`, which return the same project-space rect, rotation and radius
  the compositor draws (after keyframes, padding and camera).

### Scene assembly

`SceneBuilder` (`layout.ts`) turns the schema into a reusable `Scene`. It fills a stable layer pool in
place, so steady-state frames allocate nothing. The stable math lives in `math.ts` and is unit-tested:

- **Transforms**: centre-anchored position/scale/rotation, optional normalized `crop`, opacity and
  corner radius. Clip keyframes animate `scale` (log-space) and `x`/`y` (linear), with the left
  keyframe's easing.
- **Camera**: `project.zooms` (the canonical `ZoomSegment` from `engine/autoedit/types`) drives the
  camera when present; otherwise the top-most active keyframed clip does. The builder calls
  `cameraAt(zooms, undefined, t, { out })` directly, so the spring ramp, normalized focus clamping and
  spotlight envelope are identical to WS-7 and export. Velocity is a deterministic finite difference
  from one frame earlier. A supplied `options.camera` overrides both, and
  `options.useKeyframeCamera: false` treats keyframes as per-clip transforms instead.
- **Spotlight**: each zoom segment can carry `spotlight` (`enabled`, `dim`, `radius`, `feather`). It is
  tied to the zoom envelope, so dimming and background blur fade in/out with the zoom. Radius is a
  fraction of the visible viewport's short side; feather is a fraction of the radius. The spotlight
  is circular.
- **Masks**: `Clip.mask` supports `rounded`, `circle`, `square`, `rectangle` and `full`, with a
  border and feather. `mask.keyframes` morphs between shapes over `duration` seconds by blending
  SDFs, so webcam masks can animate without a shader permutation.
- **Webcam matte**: `Clip.effects.matte` marks a webcam clip for background removal. The layer
  shader multiplies the sampled person alpha into the colour alpha, with `matteSoftness` widening
  the confidence ramp. A missing mask renders the unmasked frame; the render loop never waits.
- **Captions**: `project.captions` are drawn after the scene post pass, so camera motion blur and
  the spotlight do not smear text. Style resolution, safe margins (6% sides, 8% top/bottom), 80%
  max width, three-line wrapping and karaoke word timing live in `engine/captions` (pure and
  unit-tested). Rasterisation happens only when the active caption/style/word changes; fades and
  scrubbing update one opacity uniform.
- **Device frames**: `Clip.frame.type` wraps a screen clip in `macos`, `browser`, `laptop` or `phone`
  chrome drawn with SDFs (traffic lights, address bar, base, notch/home indicator). Bezel thickness
  is proportional to the layer, so it scales with padding and camera zoom.
- **Padding**: `background.padding` (0–100) insets content by `1 − padding/100 × 0.4`, the same
  convention as Screen Studio/OpenScreen.
- **Fades and crossfades**: `videoFadeIn`/`videoFadeOut` produce a full-frame fade from/to black.
  `clip.crossfade` (the WS-1 overlap) blends the incoming clip over the outgoing clip across the
  actual overlap; legacy touching clips with matching `videoFade*` values use a centred window.
  Crossfade windows suppress the black fade on that edge.

### GPU pipeline

1. **Background**: one fullscreen pass. Solid, linear or radial gradient, image/video sampled with
   object-fit cover, or one of six animated presets (`aurora`, `mesh`, `waves`, `plasma`, `sunset`,
   `silk`). Image/video blur runs a dual-Kawase chain at half resolution (1–3 levels scaled by
   `background.blur`) and composites the result, roughly 0.8 ms at 1080p instead of a naive
   multi-pass blur.
2. **Layers**: one draw call per visible clip, bottom track first. The vertex shader expands the quad
   for the shadow and device frame; the fragment shader computes the shape SDF (rounded rect, circle,
   rounded square, rectangle or full), morph blend, mask feather/border, soft shadow SDF, crop/cover
   UVs and optional SDF chrome. Webcam clips with `effects.matte` sample an R8 person-alpha texture
   on unit 1 and multiply it into the colour alpha. Output is premultiplied alpha.
3. **Black fade**: one fullscreen fill pass when a fade-to-black is active.
4. **Post**: the scene renders to an offscreen target, then a present pass adds an 8-tap directional
   motion blur along the camera velocity (gated below 0.5 px/frame, capped at 16 px). When a
   spotlight is active, the same pass samples 8 taps outside the focus SDF, blurs and dims that
   region, and keeps the focus area sharp. A still camera with no spotlight skips both tap loops.
5. **Cursor**: when a visible clip has `effects.cursor` and the caller supplies `RenderOptions.cursor`,
   one SDF pass draws the themed glyph and an optional click ring. It runs after the post pass so
   camera blur/spotlight cannot smear it, and before captions so text stays on top.
6. **Captions**: active captions are rasterised with Canvas2D into a project-resolution texture
   (capped at 1920 px wide) and composited over the presented frame through the viewport rect. The
   transition from black respects `scene.blackout`; redaction blocks still run afterwards.
7. **Redaction blocks**: each active `Project.blurs` entry captures only its rotated AABB into a
   512 px scratch target at a strength-derived resolution, runs one horizontal and one vertical
   9-tap Gaussian, then composites through the rounded, feathered SDF mask. Up to 8 blocks per
   frame, two scratch textures total, zero per-frame allocations. The same pass runs in preview and
   export. Follow modes (`fixed`, `cursor`, `zoom`) only move the centre; `cursor` uses
   `RenderOptions.cursor`, an already-smoothed normalized pointer.

Textures live in a per-asset cache (`texture.ts`). A texture is uploaded only when the frame source
reports a new frame identity; one upload per changed frame, no intermediate canvas. Targets are
re-allocated only on resize. Frame budget at 1080p: < 4 ms GPU, < 2 ms JS, zero allocations in the
steady-state loop.

### Schema additions (optional, backwards compatible)

- `Background.gradient?: 'linear' | 'radial'`, `preset?: GradientPreset`, `assetId?: string`,
  `duration?: number`, `padding?: number`.
- `Clip.crop?: CropRect`, `Clip.shadow?: Shadow`, `Clip.mask?: MaskStyle`,
  `Clip.frame?: DeviceFrame`.
- `Clip.effects.cursorStyle?: 'precise' | 'soft' | 'outline'`, `cursorSize?: number` and
  `cursorIdleHide?: number` are additive cursor settings; old projects default to the precise
  theme, 1× size and a 1.5 s idle hide.
- `Project.zooms` uses the canonical `ZoomSegment` type from `engine/autoedit/types`; there is no
  second renderer-only zoom type.
- `Project.blurs?: BlurBlock[]` stores timeline redaction blocks. A block carries `start`,
  `duration`, a normalized centre/size, rotation, strength, feather, corner radius, `follow`
  (`fixed | cursor | zoom`) and an optional entry/exit `fade`. `engine/effects/blur.ts` resolves a
  block to pixels deterministically; `engine/effects/blurOps.ts` has pure add/update/remove helpers
  for the store.
- `Project.keystrokes?: KeystrokeChip[]` and `Project.keystrokeStyle?: KeystrokeOverlayStyle` add
  the optional Keys lane and burned-in chip overlay; see "Keystrokes and SFX" above.

They are all optional; existing projects render unchanged with linear gradients, no crop, no mask or
frame, and a size-derived soft shadow.

## Auto-edit

`src/engine/autoedit` is pure and framework-free. Every planner takes the frozen telemetry
contract (`TelemetryTrack`, normalized coordinates) and returns plain data, is deterministic, and
never touches React. Preview, export and thumbnails therefore share the same values.

| API                                                           | Purpose                                                                                                   |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `planAutoZoom(track, opts)`                                   | Click cluster → editable `ZoomSegment[]` + sampled `CameraKeyframe[]`.                                    |
| `buildZoomSegments` / `buildCameraKeyframes`                  | The separate halves, for the Effects lane and precomputed render tracks.                                  |
| `zoomSegmentsForClip(clip, track, opts)`                      | Remap planner blocks from recording time onto one clip's visible timeline window.                         |
| `applyAutoZoomToProject(project, clipId, track, opts)`        | Pure append/replace of those blocks in `Project.zooms`; returns `{ project, added }`.                     |
| `cameraAt(segments, track, t, opts)`                          | Camera `{ scale, cx, cy, velocity, spotlight }` at any `t` from the current (user-edited) segments.       |
| `buildCursorPath` / `sampleCursor`                            | Offline spring-smoothed cursor, sampled at any `t`; `idleHide`, shape and velocity included.              |
| `CursorOverlay` / `createCursorOverlay`                       | Per-frame cursor visual: theme, shape, squash, click ripple and blur; pass `out` to stay allocation-free. |
| `buildClickEffects` / `cursorMotionBlur` / `cursorAppearance` | Ripple + squash timing, velocity-gated blur, sprite size/hotspot.                                         |
| `planSpeedSegments` / `createSpeedMap`                        | Idle ranges from activity + speech/VAD → `SpeedSegment[]` and a monotonic source↔output time map.         |
| `buildKeystrokeChips`                                         | Shortcut/typing/named-key overlay chips with merge, hold and visibility limits.                           |
| `planSfx(track, opts)`                                        | Debounced click hits and grouped typing bursts, ready to become audio clips.                              |
| `planReframe` / `sampleReframe`                               | Smooth 9:16 or 1:1 export crop that follows the cursor and zoom focus.                                    |

`Project.zooms` (optional, additive) stores the `ZoomSegment` blocks. A segment has `start`, `end`,
`scale`, `focus { mode: 'auto' | 'fixed', x, y }`, optional `spotlight { enabled, dim, radius,
feather }` and `ease` (`spring` by default). `focus.mode: 'auto'` follows the smoothed cursor;
`'fixed'` stays on `x/y`; spotlight intensity ramps with the same zoom envelope. `cameraAt` is a
pure function of `t`, so seeking is exact. Pass a prebuilt `cursorPath` and a reused `out` state
when sampling per frame; otherwise it builds the path on demand.

Clips can start later on the timeline and trim into their source. `zoomSegmentsForClip` builds the
planner segments, offsets them by `clip.start - clip.sourceIn`, drops blocks outside
`[clip.start, clip.start + clip.duration)`, clamps partially visible ones and preserves focus,
spotlight, ease and click counts. `applyAutoZoomToProject` appends the result to `Project.zooms`,
or replaces only that clip's auto blocks with `replaceExisting`; value-identical blocks are
skipped and user blocks are never modified. It returns `{ project, added }` so the caller can
report "N zooms added". Generated ids are namespaced by clip, so two clips from the same recording
carry independent blocks.

Auto-zoom timing is click-aligned: a click cluster starts `leadIn` (default 1 s) before its first
click and reaches full scale exactly on that click, then holds through the last click and ramps
back over `tail` (default 1 s) after it. Generated blocks store the resolved `rampIn`/`rampOut`, so
`cameraAt` uses the same envelope even after trimming; `zoomSegmentsForClip` shortens the stored
ramps when it clamps a block to the clip window. The focus anchor is the click bbox centre and is
held through the ramp, so a spring-lagged pointer cannot pull the camera off the click.

The speed map is the only time mapping: `sourceToOutput` for video/audio, `outputToSource` for
editing on the compressed timeline, and `speedAt` for UI labels. Never advance speed physics in
the render loop.

## Keystrokes and SFX

Two telemetry-driven features share the same stored recording track, so both can be regenerated
long after the take. Neither depends on live recording: the inspector reads the telemetry JSON
through `findTelemetryForClip`, and the media library generates them on import from
`RecordingResult.telemetry`.

- **Keystroke overlay.** `buildKeystrokeChips` (pure) turns key events into shortcut, typing and
  named-key chips. `editor/keys/generate.ts` maps source time through the placed clip
  (`start - sourceIn + t`), clamps partially visible chips and namespaces ids `key-<clipId>-<n>` so
  regenerating replaces only that clip's blocks. Results are stored in the optional
  `Project.keystrokes`; `Project.keystrokeStyle` holds `enabled`, `position`, `size` and `opacity`.
  The Keys lane (`editor/timeline/KeystrokeLane.tsx`) renders `SegmentBlock` chips that can be
  moved, trimmed, retitled or deleted. `engine/keystrokes` owns deterministic layout and
  `render/keystrokePass.ts` burns the chips after captions and before redaction blocks, so preview
  and export match. `RenderOptions.keystrokes`/`keystrokeScale` can disable or resize the pass;
  `keystrokeStyle.enabled: false` keeps the blocks but hides the overlay.
- **Click and typing SFX.** `planSfx` (pure) debounces mouse downs and groups printable, non-modifier
  key-downs into typing bursts. `editor/keys/generate.ts` creates ordinary `kind: 'audio'` clips on
  two generated tracks — `SFX` for clicks and `SFX · keys` for grouped typing beds — so users move,
  trim or delete them with the normal clip tools and preview/export mix them like any audio. Clicks
  use `sfx-click`; bursts use `sfx-typing` with a varying `sourceIn` inside the bed.
  `engine/media/sfxAssets.ts` registers the bundled WAVs into OPFS and the shared media engine on
  demand (and the exporter ensures them before the mixdown).
- **Assets.** `public/sounds/click.wav` and `typing.wav` are synthesised by
  `scripts/generate-sfx.mjs`, dedicated to the public domain (CC0 1.0) and documented in
  `public/sounds/README.md`. They are same-origin, small (~118 kB total) and precached by the PWA.

Recording-time defaults live in `app/media/keysPreferences.ts` (`ezdit.recording.keys`,
`ezdit.recording.sfx`, both on). Generated content joins the placement's single undo entry; the
inspector's `Keys` section regenerates or removes it per clip and edits the overlay style.

## Media pipeline

`src/engine/media` is the only module that imports `mediabunny` or touches WebCodecs. Editor code
uses the barrel (`src/engine/media/index.ts`):

- `MediaEngine` — one per editor session.
  - `importFile(file, { id? })` probes a local video/audio/image and registers a `MediaAsset`
    (`id`, `name`, `file`, `fingerprint`, `metadata`). Nothing is copied into memory.
  - `getFrame(assetId, time)` returns the exact frame as a borrowed `VideoFrame | ImageBitmap`
    (the provider owns it; do not close it).
  - `getFrameLease(assetId, time)` returns a `FrameLease`; call `lease.release()` after the WebGL
    upload. Evicted frames still in use are closed only after the last lease is released.
  - `getScrubFrame(assetId, time)` decodes the nearest preceding keyframe first and returns it
    immediately (`exact: false`), while the exact frame warms in the background. Call again to
    pick up the exact frame.
  - `prefetch(assetId, fromTime, { frames? })` decodes ahead during playback (default 8 frames).
  - `getFilmstrip(assetId, { width?, count?, interval? })` returns WebP thumbnails; `getWaveform`
    returns interleaved min/max peaks.
  - `decodeAudio(assetId, { start?, end? })` returns an `AudioBuffer` for playback/mixdown.
  - `removeAsset`, `dispose`.
- `probeMediaFile(file)` → `MediaMetadata` (`kind`, `duration`, display `width`/`height`, `fps`,
  `videoCodec`, `audioCodec`, `hasVideo`, `hasAudio`, `rotation`, `sampleRate`, `channels`,
  `bitrate`, `fileSize`, `mimeType`). Frame rate is derived from packet timestamps, not metadata.
- `FrameProvider` — the frame API above, backed by `FrameCache`. Default budget: 128 MiB / 120
  frames, with decoded size estimated as `width × height × 1.5` (YUV 4:2:0). Lookups are by
  presentation interval, so a 60 fps preview hitting a 30 fps source reuses frames. Decodes on one
  asset are serialized through a `SerialQueue` so two sinks never fight over one decoder.
- `MediaRegistry` — assets plus lazily opened `VideoSampleSink`/`EncodedPacketSink` pairs; the
  source `File` is read lazily and ranged, so a 2 GB take never enters RAM.

`timelineToSource(clip, t)` remains the only timeline→source mapping. Export uses exact frame
timestamps (`index / fps`), never wall-clock playback.

Filmstrips and peaks are computed in `worker/media.worker.ts` (module worker). `MediaWorkerClient`
bridges requests; results are persisted in IndexedDB `ezdit-media-cache` keyed by
`fingerprintFile(file)` (name, size, last modified) plus generation parameters, so reopening a
project does not decode thumbnails again. IndexedDB is optional; the cache falls back to memory.

Audio playback/export shares decoded `AudioBuffer`s: range decoding is streamed chunk by chunk via
`AudioBufferSink`, so only the requested window is materialized. `PeakAccumulator` turns those
chunks into waveform peaks without holding the whole track.

### Preview audio

`src/engine/audio/schedule.ts` is the pure preview planner. `planAudioWindow(project, from,
horizon)` returns window-clipped segments with their source offset, gain and a piecewise-linear
envelope. It reuses `envelope.ts` (volume, schema fades, equal-power crossfades, mute/solo), so the
preview matches the mixdown. A segment that starts inside the window starts at the gain already
reached, and a crossfade is approximated with enough linear points to stay within 0.3% of the
equal-power curve.

`src/engine/audio/playback.ts` (`PreviewAudio`) schedules those segments on a lazily created
`AudioContext`. Playback advances in 10 s chunks with a 2.5 s preload; each chunk is decoded through
the shared media engine (`decodeAudio`), stored in an LRU keyed by asset + source window, and
scheduled with a per-clip `GainNode`. Timeline time is anchored to `AudioContext.currentTime`, so a
slow decode starts the source at the correct offset instead of drifting. Pause/seek stops every
node and suspends the context; volume/fade edits update live nodes, while timing/mute/solo edits
restart cleanly. `usePreviewAudio` owns one instance in the shell and subscribes to `transport`
directly; React never renders at playback rate.

## Export pipeline

1. Validate capability with `getFirstEncodableVideoCodec(['avc','hevc','vp9','av1'])`.
2. Render audio mixdown (if any) at 48 kHz stereo.
3. Create an offscreen canvas at project resolution.
4. `Output(Mp4OutputFormat, BufferTarget)` + `CanvasSource` + `AudioBufferSource`.
5. For each frame: draw scene at `t`, `await videoSource.add(t, 1/fps)` (backpressure-aware),
   report progress, honour `AbortSignal`.
6. Close sources, finalize, download `Blob`. Long exports will stream to OPFS with `StreamTarget`.

Fallback: ffmpeg.wasm only when WebCodecs cannot decode the source or encode H.264. It is
dynamically imported, requires cross-origin isolation, and is labelled slower in the UI.

## Recording

`startDisplayCapture` requests `getDisplayMedia` with `selfBrowserSurface: 'exclude'`,
`surfaceSwitching: 'exclude'`, `preferCurrentTab: false`, a 60 fps ideal video track, and an audio
track constrained with `echoCancellation`, `noiseSuppression` and `autoGainControl` off so desktop
sound is not treated as a voice call. `systemAudio: 'include'` and, on builds that support it,
`windowAudio: 'system'` ask the picker for sound. The returned stream keeps video and system audio
tracks separate.

Display audio is platform-dependent: Chromium returns it for Windows/ChromeOS screens, tab audio on
every desktop platform, and nothing from Linux/macOS screens or windows. `src/recorder/systemAudio.ts`
owns that capability matrix and the warning copy. When the shared surface returns no audio, the
session opens the selected monitor/loopback input through `getUserMedia`, or auto-selects the first
one, and reports which source was used. If no loopback exists the take still records, but a precise
pre-recording warning explains the platform limit and how to create a loopback (see
`docs/RECORDER.md`). A system-audio track that ends mid-take is reported without stopping the video.

The floating panel is an HTML element moved into a Document PiP window requested at 300×44 (288×40
collapsed, 64×64 dot). The window is moved to the bottom-right and measured after the compositor
settles; if niri/Hyprland tiles it into a large window, the PiP is closed and the same HUD renders as
an in-page overlay instead. Tab and window captures do not include the separate PiP window; a
full-screen capture can, so the HUD collapses to a dot and its rect is sampled into
`telemetry.hudRects` for masking. The UI states which mode is active rather than silently shipping a
panel in the video.

Recording writes encoded chunks incrementally to OPFS (MediaRecorder/WebCodecs), so a 30-minute
take does not need to fit in RAM.

The recorder accepts an optional `telemetryProvider` bridge. `src/app/media/companion.ts` owns the
persisted pairing token, adapts the loopback `createExternalTelemetryProvider` to the recorder
contract and probes the connection from the recording settings; when the bridge fails, the session
falls back to in-tab telemetry. After a take lands, `MediaLibrary` places the clips and — with the
Auto-zoom preference on — runs `applyAutoZoomToRecording` on the screen clip in the same undo entry.
`findTelemetryForClip` resolves the stored telemetry JSON for the inspector's manual regeneration.

## ML

Everything under `src/ml` is lazy: runtimes, models and workers are dynamic imports, and no ML
code sits on the preview or export critical path. Media never leaves the browser. Model binaries are
not committed; `src/ml/models.ts` installs them on demand and caches them for offline use. Exact
files, sizes, licences and the CORS/COEP rules are documented in `public/models/README.md`.

- **Webcam matte** — `createMatteProcessor(options) → { process(frame, time), dispose() }`.
  MediaPipe `ImageSegmenter` (selfie multiclass) runs in `VIDEO` mode inside a worker. The model is
  read from the offline cache; the WASM loader and binary are bundled from `@mediapipe/tasks-vision`
  as versioned Vite assets (`src/ml/mediapipeAssets.ts`), so a deployed build never needs
  `public/models/mediapipe/wasm`. The worker keeps its own copy of the 15 MB binary in Cache Storage
  and passes a `blob:` URL to Emscripten, which makes segmentation survive an HTTP-cache eviction.
  Frames are downscaled to 512 px, the confidence masks become `alpha = 1 - background`, then
  `MaskSmoother` applies temporal lerp (0.35), an optional soft threshold and a feathered edge.
  `process` resolves to `Mask { width, height, alpha: Float32Array, timestamp }` at up to
  `maxFps` (24 default); lower calls return the previous mask. Pass `offline: true` with a fresh
  processor for export: every frame is segmented in order with no throttle. The worker owns and
  closes the transferred `VideoFrame`/`ImageBitmap`. The compositor samples the mask as an alpha
  texture.
- **Matte cache** — `prepareWebcamMatte(clip, frameProvider, options)` decodes the clip through the
  shared WS-2 `FrameProvider` at up to 24 fps, clones each leased frame, runs the matte processor,
  area-downsamples the confidence mask to a 256 px 8-bit alpha and returns a time-indexed cache.
  The sample rate is reduced automatically so `count × mask bytes` stays under the 64 MiB default.
  `frameAt(sourceTime)` does nearest-sample lookup; `source` is a ready `RenderOptions.matteSource`.
  `WebcamMatteController` reconciles caches with the project in the background for preview, and
  `prepareProjectMattes(project, mediaEngine)` is the offline hook for export (build it before the
  frame loop, pass `matteSource`, dispose afterwards). VideoFrames are cloned before the worker
  takes ownership; leases are always released and `AbortSignal` cancels cleanly.
- **Transcription** — `transcribeAudio(audio, sampleRate, options) → Transcript` in a worker.
  Audio is resampled to 16 kHz mono and split into 30 s chunks with 2 s overlap; words from the
  overlap are de-duplicated, so timings stay continuous. The worker probes WebGPU first and starts
  with WASM when there is no adapter, so a WASM-only machine never downloads the 157 MB fp16
  weights by mistake. `whisper-base_timestamped` on WebGPU (`encoder fp16`, `decoder q4`) falls back
  to WASM (`q8`) both when the session cannot be created and when the first inference throws; the
  fallback is reported in the progress message. `language` forces a language; omit it (or pass
  `'auto'`) and Whisper detects it per chunk. Progress events report loading and chunk completion;
  `AbortSignal` cancels and terminates the worker.
- **Caption generation** — `generateCaptions(project, { load, language, signal })` in
  `src/app/captions` mixes the audible timeline span to 16 kHz mono with `renderMixdownChunks`,
  runs Whisper, shifts word timings by the mix offset and returns ordinary schema captions. The
  shell commits the whole track with `setProjectCaptions`, so one generation is one undo entry.
  The inspector and caption lane both open the same progress dialog.
- **Captions** — `layoutCaptions(words, options) → Caption[]` groups `CaptionWord[]` into at most
  42 chars × 2 lines, 6 s, breaking on pauses and sentence punctuation while keeping every word's
  timing for karaoke. `editCaptionText`, `splitCaption` and `mergeCaptions` are the pure timeline
  lane helpers: editing re-spreads word timings proportionally inside the same block range.
  Results are ordinary `Caption` objects from `src/state/schema.ts`.
- **Speech activity** — `detectSpeech(audio, sampleRate) → [start, end][]` is a deterministic
  energy + zero-crossing VAD with an adaptive noise floor, hangover and padding. It needs no model,
  so auto-edit can compress idle stretches (`detectIdle`) during preview.

Both models are installed explicitly through `src/ml/models.ts` and cached in Cache Storage — the
matte model in `ezdit-models-v2`, Whisper in transformers.js' `transformers-cache` — with an OPFS
fallback when the Cache API is unavailable. `MODELS` describes every file, its exact size and its
runtime variant; `downloadModel(id, { variant, allVariants, onProgress, signal, retries })` fetches
with byte progress, resumes at the first missing file, validates each body (HTML fallback, JSON
shape, TFLite/ONNX/WASM magic bytes) and only then caches it. `getModelStatus(id, { variant,
variants })` returns `ready | partial | missing | unsupported` plus byte totals without touching the
network; `clearModelCache` drops a model and the legacy `ezdit-models-v1` bucket. The caption dialog
renders that status with `ModelStatusCard` and installs the WebGPU pair **plus** the q8 fallback so a
GPU failure still works offline.

The deployed editor has no bundled weights: `public/models/` is git-ignored, and a missing path under
`/editor/` normally returns the SPA shell with status 200. The installer's magic-byte checks turn
that into a readable "server returned the app page" error instead of caching HTML. MediaPipe's WASM
runtime is bundled from the npm package instead of `public/models`, so it is always present and
versioned with the code. Remote hosts must send CORS (and ideally `Cross-Origin-Resource-Policy:
cross-origin`) because the editor is cross-origin isolated; `public/models/README.md` lists the hosts
and the self-hosting layout. The service worker skips `public/models/**`; model weights live in the
cache buckets above, not in the app-shell precache.

## Persistence

- OPFS `media/` holds source blobs keyed by media id. Writes are streamed.
- IndexedDB `ezdit` holds `projects` (JSON) and `thumbnails` (WebP blobs).
- Autosave is debounced commits of the project JSON; media is written once at import.
- Export scratch files go to OPFS and are deleted after download.

## Deployment and security

- Vercel builds two static outputs: the landing at `/` and the editor at `/editor/`
  (`vite base: '/editor/'`, `outDir: 'dist/editor'`).
- `/editor/(.*)` rewrites to the editor shell; `/editor` redirects to `/editor/`. Landing
  routes are not rewritten, so missing assets stay 404s.
- COOP `same-origin` + COEP `require-corp` are scoped to `/editor/(.*)` to enable cross-origin
  isolation (SharedArrayBuffer, wasm threads) for ffmpeg.wasm and the ML workers. The landing is
  not isolated.
- Consequence: self-host fonts, models and wasm under the editor base; any cross-origin asset
  must send CORS/CORP.
- Permissions-Policy allows `display-capture`, `camera`, `microphone` for self only.
- No backend, no telemetry, no media upload. The editor service worker is scoped to `/editor/`
  and caches only the app shell. A root `/sw.js` migration worker clears the old root-scoped
  cache and unregisters itself; see `docs/LANDING.md`.

## Performance checklist

- No allocations, closures or React setState inside the rAF loop.
- Cap DPR at 2; render at project resolution only for export.
- One texture upload per changed frame; close `VideoFrame`s deterministically.
- Keep the initial bundle < 150 kB gzip; ML/export/ffmpeg are separate chunks.
- Measure with the Performance panel and `performance.mark` around compositor and decode.

## Rust architecture

The desktop build is a Cargo workspace under `crates/`. The TS implementation above stays the
behavioural reference until T5.2 deletes it; the Rust crates port behaviour, not browser
workarounds.

### Crate map

| Crate             | Owns                                                                               | Purity              |
| ----------------- | ---------------------------------------------------------------------------------- | ------------------- |
| `ezdit-core`      | ids, timeline time helpers, geometry, `Transport`, `UserError`, telemetry contract | pure                |
| `ezdit-model`     | project schema, ids, `Store` (commands, history, transactions, subscriptions)      | pure                |
| `ezdit-scene`     | scene builder, camera, masks, placement, render math                               | pure                |
| `ezdit-autoedit`  | zoom/camera planning, cursor path, speed map, keystrokes, SFX, reframe             | pure                |
| `ezdit-telemetry` | telemetry fusion and screen mapping                                                | pure                |
| `ezdit-editor`    | timeline math, selection, snapping, pending gestures, timecode, shortcuts          | pure                |
| `ezdit-storage`   | bundle folders, library index, autosave, media registry                            | I/O                 |
| `ezdit-media`     | FFmpeg probe/decode/seek, frame cache, filmstrips, waveforms, audio decode         | worker threads      |
| `ezdit-render`    | wgpu compositor and WGSL passes over `ezdit-scene`                                 | GPU                 |
| `ezdit-audio`     | envelope/schedule planning, cpal playback, offline mixdown                         | pure + audio thread |
| `ezdit-export`    | offscreen render, NV12 conversion, encoders, MP4 mux                               | worker threads      |
| `ezdit-capture`   | platform capture backends and the recording session                                | threads             |
| `ezdit-input`     | global mouse/keyboard hooks and permission probes                                  | threads             |
| `ezdit-ml`        | whisper captions, webcam matte, VAD, model manager                                 | worker threads      |
| `ezdit-app`       | Rune shell, timeline, preview, inspector, dialogs, HUD                             | UI thread           |

Dependency direction: `app → editor → {model, scene, autoedit, telemetry} ← engines → {storage,
core}`. Engines never depend on Rune. Pure crates forbid `unsafe` and do no I/O.

### Runtime model

The UI thread owns the document [`Store`] and reads a cloneable [`Transport`] backed by atomics.
The playhead updates at display rate without rebuilding a widget tree. Decode, encode, capture and
ML run on worker threads and communicate through channels. Preview and export consume the same
`Scene`, preserving the WYSIWYG invariant.

### Recording session

`ezdit-capture` splits capture from orchestration. Platform backends implement `CaptureBackend`
(video through `FrameSink`, system audio through `AudioSink`) and `EncoderFactory` supplies one
`VideoEncoder` per source. `RecordingSession` owns the phase machine
(`idle → countdown → recording ↔ paused → stopping → stopped`, plus `cancelled`), the pause-excluding
`RecorderClock`, telemetry and finalisation. The shell calls `start(options)`, `tick()` from its
250 ms ticker, `pause`/`resume`/`toggle_pause`, `stop` or `cancel`, and `subscribe` for snapshots.

Encoders and file writes run on a worker thread; the platform sink only stamps the active take time
and sends frames over a channel, so the UI thread never encodes or touches disk. Video is written as
fragmented MP4 (one `moof`/`mdat` per second or keyframe) from AVCC samples plus the encoder's `avcC`
configuration, atomically renamed from `<name>.part`. Microphone audio is captured through cpal and
written as float WAV until the platform audio encoder lands. `RecordingResult` lists the assets
(`media/<session>-<kind>.mp4|wav`), the telemetry track (with `hudRects`), and the JSON telemetry
file for the importer.

The macOS backend (`crates/ezdit-capture/src/platform/macos`) implements `CaptureBackend` with
ScreenCaptureKit for the screen and desktop audio and nokhwa for the webcam. Surface ids are
`display:<CGDirectDisplayID>` / `window:<CGWindowID>` strings persisted in `RecordingOptions`;
display filters exclude this process's windows so the recorder HUD never enters the pixels. Frames
arrive as 32-bit BGRA and are converted to packed RGBA on ScreenCaptureKit's queue, audio as PCM and
decoded to interleaved `f32`. The backend stamps samples on the capture clock, so a shell that wants
aligned timestamps passes the same `Arc<dyn Clock>` to `SessionConfig::with_clock` and
`MacCaptureBackend::with_clock`. The system-audio gate is macOS 13+, and `MACOSX_DEPLOYMENT_TARGET`
must be at least `12.3`.

#### Windows backend (T2.5W)

`WindowsCaptureBackend` (re-exported from `ezdit-capture`) implements `CaptureBackend` with Windows
Graphics Capture for monitors and top-level windows, WASAPI shared-mode loopback for system audio
and nokhwa for the webcam. Surface ids are `display:<index>` and `window:<hex-handle>`;
`exclude_window_from_capture(hwnd)` marks the recorder HUD with `WDA_EXCLUDEFROMCAPTURE` so it stays
out of the recording. Create the backend next to the session so both share the capture clock origin.
The module is gated by `cfg(target_os = "windows")`, so Linux and macOS builds do not compile it.

#### Linux backend (T2.5L)

`LinuxCaptureBackend` (re-exported from `ezdit-capture`) implements `CaptureBackend` on Linux through
`xdg-desktop-portal` ScreenCast: the system dialog is the monitor/window picker, and a dedicated
thread owns the PipeWire main loop, converts CPU-mapped or linear DMA-BUF frames to RGBA, and
forwards them. System audio uses the default sink's `.monitor` source through cpal, and the webcam
uses nokhwa over V4L2. The backend stamps frames with the `Clock` it was built with; construct it
with `LinuxCaptureBackend::with_clock` using the session clock.

The portal is negotiated with `CursorMetadataMode::Metadata`, so the pointer is kept out of the
pixels and described by `SPA_META_Cursor`. Keep the `CursorTelemetry` handle returned by
`cursor_telemetry()`: it yields normalized cursor samples for input telemetry, and
`needs_vision_fallback()` is `true` when the compositor advertised metadata but never sent it (niri
today), which tells the editor to recover the pointer with cursor vision instead.

### Project format

`PROJECT_VERSION` is `2`. Version 2 adds `Project.assets: [ProjectAsset]` (id, name,
`relPath`/`absPath`, fingerprint, metadata). Every additive field is optional and unknown keys are
preserved through `#[serde(flatten)] extra`, so version 1 documents round-trip unchanged. JSON uses
camelCase keys; time is `f64` seconds on the timeline and `f32` only on the GPU.

A project is a bundle folder:

```text
<Name>.ezdit/
  project.json
  media/<assetId>.<ext>
  telemetry/<assetId>.json
  cache/
```

`<app data>/library.json` holds recent bundles and the last opened project. Writes are atomic
(temp file + rename). Autosave debounces 600 ms, keeps only the newest snapshot and reports
`saving | saved | error`.

### Audio engine

`ezdit-audio` splits into a pure planner and a realtime half.

- `plan` (T1.5) resolves placements, fades, equal-power crossfades, track volume, mute and solo
  into `PlannedAudioClip`s with piecewise-linear gain envelopes. Preview and export both use it.
- `Mixer` owns fixed-size segment and buffer arrays. It drains `MixerCommand`s from an `rtrb`
  ring, mixes into an interleaved f32 block and pushes retired buffers back through a second ring,
  so the audio callback never allocates, locks or drops memory. `tests/realtime_no_alloc.rs`
  guards this with a counting allocator.
- `AudioClock` is the playback master: one atomic frame counter advanced by the callback.
  `sync_transport` (control thread only) corrects `Transport` drift; the callback never touches
  the transport or its listeners.
- `PlaybackEngine` decodes 10 s chunks 2.5 s ahead on a worker thread through the `AudioSource`
  seam, applies live gain/fade edits by re-planning active segments, and follows an attached
  transport.
- `render_mixdown` streams the same planner to interleaved 48 kHz stereo f32 for export, warning
  instead of aborting on a decode failure.

### Seams

Cross-crate contracts are traits so engines and UI can be developed in parallel:

| Seam                    | Defined in      | Implemented by                             |
| ----------------------- | --------------- | ------------------------------------------ |
| `Store` + `EditCommand` | `ezdit-model`   | model ops (T1.1)                           |
| `Transport`             | `ezdit-core`    | UI, audio clock                            |
| `FrameSource`           | `ezdit-render`  | render texture cache fed by `ezdit-media`  |
| `MediaProvider`         | `ezdit-media`   | FFmpeg engine; `demo` feature for fixtures |
| `AudioSource`           | `ezdit-audio`   | `ezdit-media` decode                       |
| `MatteSource`           | `ezdit-scene`   | `ezdit-ml` matte cache                     |
| `CaptureBackend`        | `ezdit-capture` | per-OS backends (T2.5L/M/W)                |
| `InputBackend`          | `ezdit-input`   | rdev / evdev backends                      |
| `Encoder`               | `ezdit-export`  | hardware and software encoders             |
| `ExportMedia`           | `ezdit-export`  | `ezdit-media` adapter                      |

The `ezdit-media` `demo` feature (enabled by default) renders procedural screen and webcam frames
from the ported `demoScene.ts`, so preview, render and UI work without FFmpeg.

#### Media engine (T2.1)

`MediaEngine` owns the asset registry, one serialised FFmpeg decoder worker per asset and a
byte-budgeted frame cache. Decoding always happens off the caller's thread; the UI only receives
prepared frames.

- `import(path)` probes and registers a file; `register(id, path, metadata)` restores a project
  asset. `probe(path)` is also available through `MediaProvider`.
- `get_frame` / `get_frame_lease` decode the exact frame at a source time, `scrub_frame` returns the
  preceding keyframe first and warms the exact frame in the background, and `prefetch` decodes a
  short look-ahead run.
- `FrameLease.pixels` is an `Arc<FramePixels>`: cloning it is cheap, and the bytes stay valid after
  the cache evicts the entry until the last lease is dropped. `FrameLease.color` carries the
  `ColorMatrix`, `ColorTransfer` and `ColorRange` read from the stream, with a resolution-based
  fallback only when the stream says `unspecified`; never assume BT.709.
- `filmstrip` writes PNG thumbnails under the configured bundle `cache/` directory, `waveform`
  returns interleaved min/max peaks and `decode_audio` returns interleaved f32 PCM for a range.
- Decode work runs on the asset's worker thread, but `get_frame`, `scrub_frame`, `prefetch`,
  `filmstrip` and `decode_audio` wait for the answer on the calling thread. Call them from a
  decode/render worker, never the UI thread; cache hits stay synchronous and cheap.
- Software decode is the default. `decode::try_hardware_decoder` is the single hwaccel seam;
  FFmpeg 9.1 in this workspace exposes no hardware API yet, so every file takes the software path.

### ML captions

`ezdit-ml` exposes the caption pipeline as plain synchronous functions and one worker-friendly
transcriber:

- `ModelManager` maps `<app data>/models` to the `MODELS` registry. `status` reports
  `ready | partial | missing`; `download` resumes `.part` files, reports byte progress and verifies
  the pinned SHA-256 before promoting a file. GPU backends are compile-time features
  (`gpu-metal`, `gpu-vulkan`, `gpu-cuda`); loading always falls back to the CPU.
- `Transcriber::load` / `from_manager` own a whisper.cpp context. `transcribe` takes 16 kHz mono
  `f32`, an optional ISO language (or `None` for auto-detect), an `Arc<AtomicBool>` cancel flag and
  a progress callback, and returns a `Transcript` with word timestamps.
- `transcript`, `caption_layout`, `caption_edit`, `vad` and `audio` are pure helpers ported from
  `src/ml/**`; their golden fixtures live in `fixtures/golden/ml-*.json`.

Callers run these on a worker thread and forward progress over a channel; nothing here touches the
preview path.

### Render (Rust)

`ezdit-render` ports the WebGL2 compositor to wgpu behind a window-less API:

```rust
let mut compositor = Compositor::new(device.clone(), queue.clone());
compositor.resize(width, height)?;                  // preview backing size, 1× target
compositor.render(&scene, &frames, &options, &target)?; // preview texture or offscreen target
```

- `RenderTarget` names the destination view, its size and its format (`Rgba8Unorm`,
  `Bgra8Unorm` and their sRGB variants). `render_frame` creates a throwaway compositor for
  thumbnails and export.
- `FrameSource::frame` returns CPU RGBA, NV12/I420 planes, or a texture the media engine already
  uploaded. CPU planes convert with BT.709 limited-range maths in `yuv.rs` at upload time. The
  cache is keyed by asset id and a per-frame identity (`frame_key`, else the borrowed buffer
  identity): unchanged frames never re-upload, and a missing frame keeps the last good texture.
- `SceneLayer::asset_id` is `clip.media_id` for real media and `clip.id` for demo clips. Demo
  fixtures in `ezdit-media` key their frames by clip id, so the same `FrameSource` serves both
  without a special case.
- Pass order: background (solid/gradient/six presets/media cover + dual-Kawase blur) →
  SDF layers (mask morph, shadow, crop, device frame, matte alpha) → fade-to-black → post
  (camera motion blur + zoom spotlight) → cursor → captions → keystrokes → redaction blocks →
  present. The overlay passes write into an internal `Rgba8Unorm` overlay target, so the final
  present is the only pass that converts to the requested target format.
- `RenderOptions::overlays` carries the project-owned overlay content (`Overlays`: captions,
  caption theme, keystroke chips and style, redaction blocks, canvas size). `RenderOptions::fps`
  drives the motion-blur shutter. Captions and keystroke chips rasterise with the bundled Geist
  fonts into a CPU buffer and upload only when their fingerprint changes; redaction blocks use two
  fixed 512² scratch targets, capped at eight per frame.
- `next_render_scale` steps preview resolution through `1 / 0.85 / 0.7 / 0.55` from the measured
  compositor frame time; export always renders at project resolution.

#### Performance instrumentation

The compositor is instrumented with the `profiling` crate: `ezdit.frame`, `ezdit.textures`,
`ezdit.background`, `ezdit.layers`, `ezdit.post`, `ezdit.cursor`, `ezdit.overlays` and
`ezdit.present` scopes nest per frame, and `ezdit.scene_build` covers the scene builder in the app.
Build with `--features puffin` (`cargo run -p ezdit --features puffin`) to record them for
`puffin_viewer`; without the feature every scope compiles to nothing.

Two integration tests guard the budgets:

- `crates/ezdit-render/tests/allocation.rs` and `crates/ezdit-scene/tests/allocation.rs` install a
  counting global allocator and assert zero allocations across 300 steady-state frames for CPU
  frame inputs and `SceneBuilder::build`.
- `crates/ezdit-render/tests/frame_budget.rs` renders 1080p with every effect, using GPU timestamp
  queries when the adapter supports them. Debug builds print the numbers; release builds assert
  CPU < 2 ms and GPU < 4 ms per frame (software adapters skip the GPU assertion).

### Export (Rust)

`ezdit-export` owns the offline pipeline: plan → capability probe → audio mixdown → offscreen
render → NV12 → FFmpeg → container. It never reads transport state.

```rust
let plan = plan_export(&project, &settings)?;
let caps = probe_capabilities(&capability_options(&plan, &settings));
let result = export_project(&project, &options, &callbacks)?; // writes and atomically renames
```

- `plan_export` ports `plan.ts`: output size (multiples of four), fps, frame count
  (`ceil(duration * fps)`), bitrate, audio settings, 9:16/1:1 crop path and filename. `ExportPlan`
  is the single source of truth for the loop.
- `probe_capabilities` parses `ffmpeg -encoders` and probes each candidate with a few black
  frames: MP4 H.264/HEVC/AV1 and WebM VP9/AV1, hardware encoders owned by S3's platform order,
  then LGPL/BSD software encoders (`libopenh264`, `libsvtav1`, `libaom-av1`, `libvpx-vp9`). Results
  are cached per settings key; `ProbedCodecPlan::encoder` names the accepted FFmpeg encoder.
- `ExportMedia` is the media seam; `ExportFrameSource` primes exactly the frames in the resolved
  `Scene` and reuses its lease vectors. `CancelToken` makes both the audio mixdown and the frame
  loop cooperative. `ExportTarget::File` is written through a `.part` sibling and renamed into
  place; `Auto`/`Memory`/`Bundle` resolve to scratch files that `ExportResult::cleanup` may delete.
- The GPU half reuses spike S3: `ezdit_render::Compositor` renders into an `Rgba8Unorm`
  `OffscreenTarget`, `Nv12Pipeline` runs the packed BT.709 Y/UV compute passes into one storage
  buffer, and three staging slots overlap mapping with rendering and encoding. Audio is streamed
  from `render_mixdown_chunks` into a raw f32 scratch file and muxed by the same FFmpeg process.
- Progress reports phase, frame, percent, ETA, encoded bytes and audio frames; `ExportTimings`
  records render, decode, encode, audio and finalize time.

Global input is session-scoped: `ezdit_input::InputSession::start_at(origin, sink)` installs the
hooks and stamps every event's `t` in seconds from `origin`, which the recorder passes as the
capture clock's instant. `stop()` drops the sink, so no events reach the app outside a take.
`ezdit_input::probe_permissions()` reports macOS Accessibility/Input Monitoring and Linux
`/dev/input` access, and `PermissionKind::fix()` returns the one-sentence remedy.

### Conventions

- Pure crates use `#![forbid(unsafe_code)]`; `unsafe` is limited to FFI modules with `// SAFETY:`.
- No `unwrap`/`expect`/`panic!` outside tests. Every `UserError`/`StorageError` `Display` is one
  actionable sentence.
- Edits are pure functions returning the input unchanged when nothing moves; one gesture is one
  undo entry through `Store::begin_transaction` / `commit_transaction` / `cancel_transaction`.
- `timeline_to_source(clip, t)` is the only timeline→source mapping; the speed map is the only
  output↔source mapping.
- Golden fixtures in `fixtures/golden/` are the parity oracle for ported logic.
