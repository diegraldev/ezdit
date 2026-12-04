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

## Render loop (preview)

- `transport` owns time, play state and duration as a plain observable (no React state).
- `PreviewCanvas` runs a single `requestAnimationFrame` loop:
  1. resize the drawing buffer to CSS size × DPR (capped at 2);
  2. compute the project→preview fit with `fitProject`;
  3. build visible layers (demo scene today, decoded frames later);
  4. `Compositor.render(scene, time)`.
- The playhead and clock subscribe to `transport` and write `transform`/`textContent` directly.
  React never re-renders at 60 Hz.
- Compositor: one fullscreen background shader, then one textured quad per layer. Rounded corners
  and alpha are computed in the fragment shader from a signed distance field. Textures are cached by
  layer id and re-uploaded only when the source frame changes.
- Frame budget at 1080p: < 4 ms GPU, < 2 ms JS, zero allocations in the loop. Uploads use the
  decoded `VideoFrame` directly; no intermediate canvas.

## Media pipeline

`openVideoFile(file)` creates a mediabunny `Input` over a `BlobSource`. Reads are lazy and ranged.
`VideoSampleSink.getSample(t)` returns the frame displayed at `t`; samples are closed immediately
after upload. A small LRU (planned) keeps the current GOP warm for scrubbing.

`timelineToSource(clip, t)` is the only time mapping. Export uses exact frame timestamps
(`index / fps`), never wall-clock playback, so slow machines still produce complete files.

Audio playback uses an `AudioContext` graph per active clip (gain node + fades). Export uses
`OfflineAudioContext` (`renderMixdown`) to produce one buffer for the muxer.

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
`surfaceSwitching: 'exclude'`, `preferCurrentTab: false`, system audio included when available, and
60 fps ideal. The returned stream keeps video and system audio tracks separate.

The floating panel is an HTML element moved into a Document PiP window, which floats above other
apps. Chromium excludes that PiP window from capture; this is currently Windows-only. Elsewhere the
panel renders as a compact in-app overlay and the recorded frame is cropped/inset after the take.
The UI states which mode is active rather than silently shipping a panel in the video.

Recording writes encoded chunks incrementally to OPFS (MediaRecorder/WebCodecs), so a 30-minute
take does not need to fit in RAM.

## ML

- **Webcam matte**: MediaPipe `ImageSegmenter` in `VIDEO` mode with GPU delegate. Each frame yields
  a confidence mask; the compositor samples it as an alpha texture (edge soften + spill suppression
  in the shader). Runs off the render thread where possible.
- **Subtitles**: transformers.js `pipeline('automatic-speech-recognition', 'whisper-base')` on
  WebGPU, WASM fallback. Audio is resampled to 16 kHz, chunked with overlap, and word timestamps are
  mapped back to timeline seconds. Results are ordinary captions and fully editable.

Both are lazy-loaded, cache weights in the browser, and never upload media.

## Persistence

- OPFS `media/` holds source blobs keyed by media id. Writes are streamed.
- IndexedDB `ezdit` holds `projects` (JSON) and `thumbnails` (WebP blobs).
- Autosave is debounced commits of the project JSON; media is written once at import.
- Export scratch files go to OPFS and are deleted after download.

## Deployment and security

- Static Vite build on Vercel; SPA rewrite; immutable hashed assets.
- COOP `same-origin` + COEP `require-corp` on all routes enable cross-origin isolation
  (SharedArrayBuffer, wasm threads) and are required by ffmpeg.wasm.
- Consequence: self-host fonts, models and wasm; any cross-origin asset must send CORS/CORP.
- Permissions-Policy allows `display-capture`, `camera`, `microphone` for self only.
- No backend, no telemetry, no media upload. The service worker caches only the app shell.

## Performance checklist

- No allocations, closures or React setState inside the rAF loop.
- Cap DPR at 2; render at project resolution only for export.
- One texture upload per changed frame; close `VideoFrame`s deterministically.
- Keep the initial bundle < 150 kB gzip; ML/export/ffmpeg are separate chunks.
- Measure with the Performance panel and `performance.mark` around compositor and decode.
