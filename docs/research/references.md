# Reference research: how "aesthetic" screen-recording editors work

Goal: extract the algorithms, data model and libraries behind the polished demo-video look. The
research was done while ezdit was a browser PWA; the algorithms it documents still drive the Rust
engines, while the "pure browser" feasibility notes are a historical constraint. Everything below was
read at source level on 2026-12-03/04.

| Project                                                                                                                     | Stack                                 | License  | What to learn                                          |
| --------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | -------- | ------------------------------------------------------ |
| [OpenScreen](https://github.com/getopenscreen/openscreen) `dcc56c7`                                                         | Electron/React + Rust wgpu compositor | MIT      | Auto-zoom planner, cursor telemetry, frame layout      |
| [Recordly](https://github.com/webadderallorg/recordly) `e143a2b`                                                            | Electron/React + PixiJS               | AGPL-3.0 | Dwell heuristics, cursor trail/sway, WebCodecs export  |
| [Cap](https://github.com/CapSoftware/Cap) `a91ab1c`                                                                         | Rust (GPUI + Rust renderer)           | AGPL-3.0 | Spring camera/cursor, click anticipation, blur math    |
| [Screenity](https://github.com/alyssaxuu/screenity) `e9abefc`                                                               | Chrome MV3 extension                  | GPL-3.0  | Browser tab capture, in-page cursor FX, MediaPipe WASM |
| [Screen Studio](https://screen.studio/guide/auto-zoom) / [Focusee](https://focusee.ai/screen-recorder-with-automatic-zoom/) | Closed                                | —        | Click-first auto-zoom, smoothed cursor, smart framing  |

OpenScreen (MIT) is the only implementation safe to port directly; Cap/Recordly are algorithm references.

## 1. Auto-zoom

### 1.1 Data model: telemetry is a separate track

All references record the pointer as data, never by analysing pixels:

```ts
// OpenScreen .cursor.json; Recordly/Cap use the same shape
{ timeMs, cx, cy,                       // normalized 0..1 to the captured display
  visible, interactionType?, mouseButton? }  // move|click|double-click|right-click|middle-click|mouseup
```

OpenScreen samples the OS pointer natively and writes `.cursor.json` next to the video (clicks need
macOS Accessibility or Linux `/dev/input`); Recordly uses `uiohook-napi`; Cap stores
`CursorEvents { moves[], clicks[] }` and maps recording time → timeline time on read.

Two invariants: telemetry is in **source-media time** and goes through the same trim/cut/speed map as
video; **clicks** decide _when_ to zoom, movement decides _where the camera follows_.

### 1.2 OpenScreen: deterministic "shot" planner (MIT)

`src/lib/ai-edition/timeline/zoom-suggestions.ts` is a pure function over clicks, no ML:

1. Keep `click / double-click / right-click / middle-click`. Drop a press during which the cursor hid
   (a slider drag) and drop clicks in the last **1000 ms** (the Stop button).
2. Group clicks into shots: gap ≤ **3000 ms**, merging only while the union bbox still fits at some
   depth plus **12 %** margin. Auto depths **1.25× / 1.5× / 1.8×**, deepest that fits (manual up to 5×).
3. Span = first click − **500 ms** to last click + **1500 ms**, min hold **1800 ms**. Open wide for
   **2500 ms**, close wide for **1000 ms**.
4. Resolve collisions: at least **1500 ms** of wide shot between zooms _including ramps_. Merge when
   on one clip and still fits, else drop the shot with fewer clicks. Manual zooms never move.
5. Focus starts at the click-cluster bbox centre, then follows the cursor with distance-adaptive
   exponential smoothing (`min 0.1`, `max 0.25`, ramp 15 % of frame, corrected to content time so
   preview and any export fps match). Soft-clamp so the viewport stays in frame: `margin = 0.5/scale`.
6. Scale interpolates in **log space**, focus travels linearly. Duration `600 + 550·ln(scale)` ms
   (723 ms at 1.25×, 923 ms at 1.8×, 1485 ms at 5×); easing `cubic-bezier(.16,1,.3,1)` or a
   critically damped spring `1−(1+7t)e^(−7t)`.
7. Chaining: next zoom < **1500 ms** after the previous ends → pan across in **1000 ms**, never zoom
   out and back in (the "yo-yo" rule).

### 1.3 Cap: spring-led, continuous camera

Cap rejects fixed durations. `crates/rendering/src/zoom_spring.rs` precomputes three channels at
**125 Hz (8 ms)**: `amount`, `center`, `activity`. Each is an analytic **mass–spring–damper** chasing
step targets; velocity carries across retargets, so starts/ends/re-aims are just target changes.

- **All pointer moves participate**, not only clicks. Moves are greedily clustered into boxes limited
  to **50 % × 70 % of the visible zoomed viewport**; leaving the box re-aims the camera. Hovering into
  a corner pans there without a click.
- Zoom spring defaults **200/40/2.25**; new projects **205/33.3/1.5** = 90 % in **317 ms**, within 1 %
  by **500 ms**, no overshoot (`crates/project/src/configuration.rs`).
- Segments still come from click clusters, but motion is the spring, so seeking/export are identical.

Takeaway: OpenScreen's region model is easier to edit; Cap's spring is what makes it feel expensive.
Best of both: author regions, drive the envelope with a spring, keep it a pure function of `t`.

### 1.4 Recordly: dwell + post-click classification

`cursorInteractionCandidates.ts` adds signals OpenScreen rejects: a visible run with movement
< **0.02** frame for **450–2600 ms** is a dwell candidate; the next ~300 ms of trajectory classifies
the click (slow down = dropdown, horizontal drag = text selection, stay = text field, explicit
double-click = stronger). Clusters merge at **2500 ms** with **500 ms** padding, scored 900–1500.

Screen Studio/Focusee are click-first in public docs; Focusee also zooms "typing sections". Screen
Studio offsets zooms so the webcam never covers the cursor ("smart framing").

### 1.5 Browser replication

`getDisplayMedia` gives pixels, not events; there is **no global pointer API**. Quality depends on surface:

| Mode                                                         | Telemetry                                                  | Auto-zoom                 |
| ------------------------------------------------------------ | ---------------------------------------------------------- | ------------------------- |
| A. Same-origin demo page (ezdit opens it, or records itself) | `pointerrawupdate`, clicks, element rects, computed cursor | Best                      |
| B. Any web-app tab + "Demo Bridge" snippet/bookmarklet       | Full, via `window.opener.postMessage`                      | Best                      |
| C. Native app window / whole screen                          | None                                                       | Manual only (or CV, §2.2) |

Port of OpenScreen for A/B:

```ts
const clicks = detectClicks(samples); // drop drags + stop click
const shots = groupIntoShots(clicks, 3000); // bbox must fit at a depth
shots.forEach((s) => {
  s.start = s.first - 500;
  s.end = Math.max(s.last + 1500, s.start + 1800);
});
resolveConflicts(shots, 1500); // merge or drop
```

Pitfalls: capture `pointerrawupdate` + `getCoalescedEvents()`, dedupe by `timeStamp`, store 60 Hz
(~10k samples/min); normalize to the capture rect _at that moment_ and record resize events; keep
normalized coords so 1080p/4K share one plan; tag HUD/Stop clicks from the HUD window instead of
guessing; compute `zoomAt(t)` once and use it for preview + export (never advance physics in rAF
during export).

## 2. Cursor

### 2.1 Native pipeline and rendering

- Capture position at 60–1000 Hz plus button down/up and **cursor type** (`arrow`, `hand`, `ibeam`,
  `grab`, `resize`). The real cursor is excluded from the captured surface and redrawn from telemetry.
- Sprite PNG/SVG per state with **fractional hotspot** (0..1 of the image), so scaling 1.5–6× never
  drifts the click point (`cursorThemes.ts`). OpenScreen defaults: size **3.6×** (≈98 px arrow at
  1080p), smoothing **0.3** (≈95 ms lag), cursor blur **0.35**, click bounce **1**.
- Smoothing (`cursorPathSmoothing.ts`): resample **240 Hz**, split into maximal visible runs (never
  smooth across a hidden gap), run a **semi-implicit Euler spring** per axis offline. It is a ~3 Hz
  low-pass that removes tremor in one pass and is deterministic, so preview == export. At 0 it is raw
  interpolation; stiffness/damping/mass sweep ~760→340, 34→58, 0.55→1.0.
- Cap extras (`cursor_interpolation.rs`): **anticipation** — snap the target to the press position up
  to **500 ms** before it, stiffen the spring **175 ms** before (530/40/1); **lag compensation** —
  sample the target `friction/tension` seconds ahead so the drawn cursor matches the video; decimate
  to 60 fps, drop <1/1920-frame duplicates, detect shake (0.015 UV / 100 ms) and calm it.
- Click FX: 180 ms squash/stretch, expanding ring, optional sound, idle auto-hide. Recordly adds an
  optional **trail** and velocity-based **sway** (max π/18 rad, speed/1400 px·s⁻¹).

### 2.2 Browser reality

| Surface                                  | Pointer events    | Real cursor in pixels              | Can hide it? | Verdict                              |
| ---------------------------------------- | ----------------- | ---------------------------------- | ------------ | ------------------------------------ |
| **Tab capture** (own or Demo Bridge tab) | Yes, from page JS | **No** — cursor is not tab content | N/A          | Best: synthetic cursor, full styling |
| **Window capture**                       | No                | Usually yes (platform-dependent)   | No web API   | Baked; cosmetic only                 |
| **Screen/monitor capture**               | No                | Yes                                | No web API   | Baked; cosmetic only                 |

- `MediaTrackConstraints.cursor` (`never|always|motion`) is a Chromium prototype created **2026-09-17**
  ([chromestatus 5090039641014272](https://chromestatus.com/feature/5090039641014272)); not shippable
  yet, feature-detect with `getSupportedConstraints().cursor`.
- `CaptureController` only controls focus/zoom of the captured surface ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/CaptureController)).
- For tab capture, `cursor:none` on the demo root + synthetic drawing is exact and free. On each move
  read `getComputedStyle(document.elementFromPoint(x,y)).cursor` to choose the sprite.
- **Demo Bridge** (cheap, our idea): a ~30-line snippet/bookmarklet in the demo tab sets `cursor:none`
  and streams `{t,x,y,type,targetRect}` to the recorder via `window.opener.postMessage`. Full
  auto-zoom/cursor on third-party web apps, no extension.
- **CV extraction** for baked footage is offline-only: [cursor-motion-detector](https://github.com/ldenoue/cursor-motion-detector)
  feeds a 3-frame tensor (R=grey, G=|fₜ−fₜ₋₁|, B=|fₜ−fₜ₋₂|) to a temporal MobileNetV4/YOLO heatmap,
  runs in-browser with WebGPU/ONNX. ~10–30 ms/frame, fails on animated content, gives no clicks.
  Opt-in "extract cursor (beta)" only.
- Removing a cursor already baked into pixels without inpainting is impossible. Restyling requires
  tab capture (or `cursor:"never"` once shipped).

### 2.3 Rendering plan

Draw frame → smoothed position (same 240 Hz spring as export) → sprite scaled by `size×` with fixed
hotspot → sway rotation → click squash + 350 ms ring (`r 0→2.2×`, alpha .5→0) → optional 4-tap
directional blur when `|v| > ~800 px/s` or a fading trail → fade out after 1.5 s idle.

## 3. Backgrounds, padding, corners, shadows

`src/lib/compositeLayout.ts` + `crates/compositor/src/frame_geometry.rs`:

- **Padding** `content = 1 − (padding/100)·0.4`; default 50 leaves 80 % of each axis (range 0–100).
  "Auto" aspect shapes the canvas around the composition so the border is even.
- **Radius** default **40 px** at 1080p (0–64, clamped to half the short side). **Shadow** = SDF
  rounded-rect penumbra, intensity **0.6**, drawn in the same pass (near-free). Web equivalent
  `box-shadow: 0 24px 80px rgba(0,0,0,.35)`.
- **Frames**: macOS window, browser chrome, device body. The frame pushes outward; the screen keeps
  its size and padding is measured from the frame's outer edge.
- **Backgrounds**: colour, CSS linear-gradient (parse angle+stops), image, video, animated gradient.
  `wallpaperMotion: none|drift|aurora|waves` is a time-parameterised shader. Background blur is a
  dual-Kawase blur: **+0.77 ms/frame** at 1080p vs +4.53 ms naive. Recordly seeks a looping video to
  the exact frame time (with decoder fallback); for us decode the wallpaper with WebCodecs at
  `t % duration` for deterministic export.
- **Webcam layouts**: PIP with 8 anchors, circle/square mask, side-by-side, top/bottom, full-camera;
  reactive scaling shrinks the bubble during screen zooms.

Browser: one WebGL2 pass (background → half-res Kawase blur → screen quad with rounded SDF + shadow
SDF → webcam → cursor → captions). Cache the shadow sprite per geometry; never use CSS `filter`/
`box-shadow` for output pixels. One pure `layout(project, canvasSize)` shared by preview, export and
thumbnails.

## 4. Motion blur

Two effects: **directional** (panning) and **radial/zoom** (transition).

- Cap compares current/previous screen bounds (movement px/UV, size delta, zoom magnitude), gates by
  a motion threshold, builds a movement vector or zoom centre + strength, and scales by `fps/baseline`
  so 30/60 fps match. OpenScreen uses **8 taps**; measured **+1.76 ms/frame** at 1080p60.
- Recordly `motionBlurFilter.ts`: **8 symmetric pairs**, `u=(i+.5)/pairs·2.5`, weight `exp(−.5u²)`,
  offsets `±u·delta`, disabled below 2 px. `zoomBlurFilter.ts`: up to **32 radial taps** toward the
  centre with `1/(1+3c²)` weights.
- Browser: fragment shader with 8–12 taps along `velocityUV` or `(centreUV−uv)`; use half-res at 4K;
  gate on speed; never blur captions/HUD. Cursor blur is separate (4 taps or a 3–5 sample trail).
  Most of the "smooth" feel is log-space zoom + long ease + spring cursor; blur is the 0.2–0.4 finish.

## 5. Webcam overlay + background removal

- `getUserMedia` 720p/1080p; mirror is a flag, not baked. PIP at 8 anchors, margin 5 % of the short
  axis, size 15–50 % of the canvas reference dimension, shadow, reactive shrink during zooms.
- Both references use **MediaPipe Selfie Segmentation** (`selfie_segmentation_landscape.onnx`,
  **256×144** OpenScreen / 256×256 Cap). OpenScreen measured **+0.47 ms/frame** on CPU with 2 intra-op
  threads vs +1.03 ms for DirectML; cost is flat in input resolution.
- Browser: `@mediapipe/tasks-vision` **ImageSegmenter**, `runningMode:"VIDEO"`,
  `outputConfidenceMasks:true`, GPU delegate ([sample worker](https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/workers/image-segmenter.worker.ts)):

```ts
const seg = await ImageSegmenter.createFromOptions(vision, {
  baseOptions: { modelAssetBuffer, delegate: 'GPU' },
  runningMode: 'VIDEO',
  outputCategoryMask: false,
  outputConfidenceMasks: true,
});
seg.segmentForVideo(bitmap, timestampMs, (r) => {
  /* mask → texture */
});
```

- Run the mask at **15–30 fps**, not 60; temporal `lerp(prev, cur, .35)`, 2–3 px feather, small
  open/close for hair flicker. Mid laptop: ~2–4 ms GPU, ~5–10 ms CPU at 256×144.
- Modes `none | blur (Kawase before masking) | image/gradient | transparent`. Transparent over a busy
  screen needs an outline/shadow. Run in a worker with `OffscreenCanvas`, one WebGL context total.

## 6. Recording UI that is not in the output

### 6.1 Document Picture-in-Picture

`documentPictureInPicture.requestWindow({width,height,disallowReturnToOpener:true})` gives an
**always-on-top** arbitrary-HTML window ([Chrome docs](https://developer.chrome.com/docs/web-platform/document-picture-in-picture)).
Needs a gesture; one window; cannot be positioned by script.

- It is a separate OS window, so when capturing a **tab or another window** the HUD is outside the
  captured surface and **does not appear** in the recording. This is the clean architecture.
- When capturing the **whole monitor**, the PiP window **is captured** by default. Chromium has an
  in-progress flag `kExcludePipFromScreenCapture` ("Exclude Picture-in-Picture windows from screen
  capture", [flag_descriptions.h](https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/flag_descriptions.h))
  and an open standards request ([#330](https://github.com/w3c/mediacapture-screen-share/issues/330));
  neither is a shipping web API. Do not rely on it.
- The PiP document is same-origin: direct JS/`postMessage` works, and its keyboard events are usable
  as shortcuts while the demo keeps focus.

### 6.2 Element / Region Capture

- **Element Capture** (`RestrictionTarget.fromElement` + `track.restrictTo`, Chrome 132+) captures only
  that element and descendants; overlays/siblings are excluded even when visually on top
  ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Screen_Capture_API/Element_Region_Capture)).
  The element must form a stacking context and be flattened:
  `isolation:isolate; transform-style:flat; background:white`.
- **Region Capture** (`CropTarget.fromElement` + `track.cropTo`, Chrome 104+) crops to the bbox only;
  overlapping overlays still appear.
- Both are same-tab only and require the capturing page to call them on its own track. Useful for
  "record this tab", not for an arbitrary other tab.

### 6.3 `getDisplayMedia` options that matter

| Option                                               | Value                             | Why                                                                         |
| ---------------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------- |
| `video.displaySurface`                               | `monitor\|window\|browser`        | Hint; read back `track.getSettings().displaySurface`                        |
| `selfBrowserSurface`                                 | `"exclude"`                       | Keeps the capturing tab out of the picker (no hall of mirrors)              |
| `surfaceSwitching`                                   | `"exclude"`                       | Hides Chrome's "share this tab instead" bar                                 |
| `monitorTypeSurfaces`                                | `include/exclude`                 | Restrict picker to screens or not                                           |
| `systemAudio`                                        | `"include"`                       | Ask for tab/system audio (user must tick "share audio"; platform-dependent) |
| `preferCurrentTab`                                   | `false` (true for self-recording) | Picker ordering                                                             |
| `controller` + `setFocusBehavior("no-focus-change")` | —                                 | Do not steal focus on start                                                 |

### 6.4 Recommended UX

1. **Tab capture (default)**: HUD in Document PiP / a small separate PWA window; the tab contains only
   the demo. No cursor in pixels; full telemetry with Demo Bridge.
2. **Window capture (desktop apps)**: HUD in PiP outside the window. Cursor baked; manual zooms.
3. **Full-screen (fallback)**: warn the HUD will be visible. Mitigate by auto-hiding it after 2 s idle
   and revealing near an edge, reserving a bottom safe strip cropped at export, or controlling from a
   phone (feature #10). Never claim a DOM overlay can be hidden from monitor capture.

## 7. Export pipeline

- **OpenScreen**: one Rust/wgpu compositor is the only source of pixels; preview and export call the
  same `compose_frame`. Frames → GPU H.264 encoder (CPU fallback), audio mixed separately, muxed by
  ffmpeg (`export_control.rs`, `remux.rs`). The CLI drives the same pipeline headlessly.
- **Recordly**: Pixi renders each frame to a canvas → `VideoEncoder` → **mediabunny** MP4 muxer; audio
  has its own encoder/mux path (`modernWebCodecsBackend.ts`, `muxer.ts`). This is exactly the browser
  architecture.
- **Cap**: native encoders (Media Foundation/VideoToolbox/VAAPI) + custom muxer; not portable.

Browser plan:

```
demux (mediabunny) → VideoDecoder → VideoFrame(t)
wallpaper/video → texture ; telemetry → zoomAt(t), cursorAt(t), layout(t)
        → WebGL2 composite → OffscreenCanvas
        → new VideoFrame(canvas,{timestamp:t*1e6,duration})
        → VideoEncoder (avc1/vp09/av01) → EncodedVideoChunk
        → mediabunny Output(Mp4OutputFormat) → StreamTarget / file
audio: decode → OfflineAudioContext mix → AudioEncoder(AAC) → mux
```

Rules:

1. Deterministic clock `t = frame/fps`; no `performance.now()`, CSS animations or rAF physics.
2. One `renderFrame(t)` for preview and export (different resolution only).
3. Frame-accurate seek with mediabunny packet/`VideoSampleSink` + `VideoDecoder` from the previous
   keyframe; do not set `video.currentTime` per frame (short-clip `<video>` + rVFC is an MVP fallback).
4. Backpressure: cap `encodeQueueSize` at 8–16, await `dequeue`, `frame.close()` after `encode()`.
5. Audio is sample-accurate: mux by timestamp, not frame count; speed changes need resampling and the
   same speed map as video frames.
6. Stream, don't buffer: File System Access `showSaveFilePicker` + `createWritable`, 8–16 MB chunks.
7. Probe `VideoEncoder.isConfigSupported`: H.264 High (`avc1.640028`/`avc1.4d002a`) primary, VP9/AV1
   in WebM fallback; Safari H.264; Firefox narrower.
8. Bitrate ≈10–16 Mbps for 1080p60, 30–45 Mbps for 4K; add 8 Mbps/30 fps "web" preset.
9. GIF: 12–15 fps, 480–640 px, median-cut palette; MP4 is the default.
10. ffmpeg.wasm only for containers/codecs WebCodecs lacks (subtitle mux, odd audio); 5–20× slower,
    memory-hungry, never primary.

## 8. Auto-subtitles from audio

OpenScreen uses bundled **whisper.cpp** with word timestamps and abandoned Transformers.js/ORT-WASM
because it ran at ~0.5× realtime on tiny models (`src/lib/captioning/transcribe.ts`). The PWA
equivalent is **Transformers.js v3 + WebGPU**:

```ts
const asr = await pipeline(
  'automatic-speech-recognition',
  'onnx-community/whisper-base_timestamped', // or large-v3-turbo_timestamped
  { device: 'webgpu', dtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' } },
);
const out = await asr(float32Mono16k, {
  return_timestamps: 'word',
  chunk_length_s: 30,
  stride_length_s: 5,
  language: 'en',
});
```

- Word timestamps work with `*_timestamped` checkpoints ([transformers.js #820](https://github.com/huggingface/transformers.js/issues/820)).
  Sizes/latency: tiny ~40 MB, base ~80 MB, small ~250 MB, large-v3-turbo ~800 MB (first load).
  Cache in Cache API/OPFS, show progress, never block editing.
- Decode to 16 kHz mono `Float32Array` with `OfflineAudioContext`/`AudioDecoder` in a worker.
- Chunk words into captions: ≤~42 chars/line, 2 lines, min 0.8 s, break at punctuation/pauses; keep
  word times for karaoke. Snap to silence so no word is cut.
- Pass a vocabulary prompt (product names/acronyms) or post-replace.
- **Transcript editing** (delete words → cut those ranges) is the killer feature; map word times
  through cuts/speed with the same timeline function as zooms.
- Burn-in with a cached glyph atlas (one raster per segment, not per frame); optional SRT/VTT export.

## 9. Data model and preview/export parity

```ts
type Project = {
  media: { video: FileRef; duration; width; height };
  telemetry: Sample[]; // source time
  timeline: { cuts: Range[]; speed: SpeedRegion[] };
  zooms: Zoom[]; // authored/auto, timeline time
  cursor: { style; size; smoothing; clickFx };
  frame: { background; padding; radius; shadow; aspect };
  webcam: { layout; mask; bg: 'none' | 'blur' | 'image' | 'transparent' };
  captions: CaptionChunk[];
  annotations: Annotation[];
};
```

Everything animated is a pure function of programme time; store authored params, not baked keyframes,
so changing easing/depth re-renders correctly. Undo = patches (Immer); document in IndexedDB, media in
OPFS/File System Access. One `timelineToSource`/`sourceToTimeline` pair used by zooms, cursor, captions
and audio — a second mapping is the usual cause of "captions drift after a cut".

## 10. Ten extra features worth building

| #   | Feature                                                                                             | Value                                                       | Difficulty |
| --- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | ---------- |
| 1   | **Demo Bridge** (snippet/bookmarklet streaming pointer, clicks, element rects from any web app tab) | Real auto-zoom/cursor on third-party demos, no extension    | M          |
| 2   | **Element-targeted zoom** (zoom to clicked DOM node bbox + padding, not a point)                    | Frames the actual button/panel, survives responsive layouts | M          |
| 3   | **Auto silence removal + idle speed-up** (2–4× when nothing happens)                                | 30–50 % shorter demos, zero manual cutting                  | M          |
| 4   | **Keystroke/shortcut overlay** (real keycap chips from keydown telemetry)                           | Makes keyboard-driven demos legible                         | S          |
| 5   | **Brand kits / demo presets** (gradient, radius, shadow, cursor, zoom depth, caption style)         | Consistent polished output with no tuning                   | S          |
| 6   | **Scripted demo runner with virtual cursor** (click/type/hover steps → perfect take)                | Retake-free demos, docs/CI assets                           | L          |
| 7   | **Tracked redaction** (blur/mask regions following an element or moving area)                       | Safe sharing of emails, tokens, customer data               | M          |
| 8   | **Auto vertical reframe (9:16)** with per-zoom pan/scan and safe areas                              | Shorts/TikTok from the same take, no re-edit                | L          |
| 9   | **Loop-perfect GIF/MP4 + poster frame** (crossfade/boomerang, auto still)                           | Drop-in assets for docs, READMEs, landing pages             | S          |
| 10  | **Voiceover studio** (record over the edit, per-sentence retakes, auto-duck, waveform)              | Pro narration without leaving the browser                   | M          |

## Sources

- OpenScreen: <https://github.com/getopenscreen/openscreen> — `src/lib/ai-edition/timeline/zoom-suggestions.ts`,
  `src/lib/zoomMath/*`, `src/lib/cursor/cursorPathSmoothing.ts`, `src/lib/compositeLayout.ts`,
  `src/native/sceneDescription.ts`, `crates/compositor/src/{frame_geometry,segmentation,regions}.rs`,
  `technical-documentation/engineering/rendering-performance.md`; <https://getopenscreen.com/features/auto-zoom/>
- Recordly: <https://github.com/webadderallorg/recordly> — `zoomSuggestionUtils.ts`,
  `cursorInteractionCandidates.ts`, `smoothedCursorState.ts`, `cursorSway.ts`, `motionBlurFilter.ts`,
  `zoomBlurFilter.ts`, `modernWebCodecsBackend.ts`, `muxer.ts`
- Cap: <https://github.com/CapSoftware/Cap> — `crates/rendering/src/{zoom_spring,spring_mass_damper,cursor_interpolation}.rs`,
  `crates/project/src/configuration.rs`, `crates/camera-effects/src/segmentation.rs`
- Screenity: <https://github.com/alyssaxuu/screenity> — `src/pages/Content/utils/CursorModes.jsx`,
  `src/pages/Recorder/webcodecs/*`, `src/assets/mediapipeVision/*`
- Screen Studio: <https://screen.studio/guide/auto-zoom>, <https://screen.studio/guide/adding-editing-zooms>;
  Focusee: <https://focusee.ai/screen-recorder-with-automatic-zoom/>
- Document PiP: <https://developer.chrome.com/docs/web-platform/document-picture-in-picture>; flag:
  <https://chromium.googlesource.com/chromium/src/+/main/chrome/browser/flag_descriptions.h>; issue:
  <https://github.com/w3c/mediacapture-screen-share/issues/330>
- Element/Region Capture: <https://developer.mozilla.org/en-US/docs/Web/API/Screen_Capture_API/Element_Region_Capture>,
  <https://developer.chrome.com/docs/web-platform/element-capture>
- `getDisplayMedia`: <https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getDisplayMedia>;
  cursor constraint: <https://chromestatus.com/feature/5090039641014272>; `CaptureController`:
  <https://developer.mozilla.org/en-US/docs/Web/API/CaptureController>
- WebCodecs + muxing: <https://developer.mozilla.org/en-US/docs/Web/API/VideoEncoder>,
  <https://mediabunny.dev/>, <https://webcodecsfundamentals.org/basics/muxing/>; insertable streams:
  <https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor>
- MediaPipe Image Segmenter web: <https://ai.google.dev/edge/mediapipe/solutions/vision/image_segmenter/web_js>;
  sample: <https://github.com/google-ai-edge/mediapipe-samples-web/blob/main/src/workers/image-segmenter.worker.ts>
- Whisper word timestamps: <https://github.com/huggingface/transformers.js/issues/820>,
  <https://huggingface.co/onnx-community/whisper-base_timestamped>; cursor CV:
  <https://github.com/ldenoue/cursor-motion-detector>
