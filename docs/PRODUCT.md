# Product

## Vision

**ezdit** makes a polished software demo in minutes, without installing anything. It is a browser
video editor focused on the screen-recording workflow: record once, get an auto-zoomed, captioned,
beautifully framed video ready for X, YouTube or a changelog.

The reference feel is Screen Studio / OpenScreen / Recordly. The difference: 100% client-side,
installable as a PWA, free of uploads and watermarks.

## Target user

Developers, designers and founders recording product demos, bug reports, changelogs and launch
videos. They want good defaults, not a professional NLE. Their machine is a laptop with a Retina
display and Chrome or Edge.

## Recording

- Capture the full desktop, a single window or a browser tab.
- Capture webcam and microphone, plus system audio when the OS/browser allows it.
- Show a compact floating control panel (timer, stop, pause, mic/cam toggles) that stays above
  other windows while the user demonstrates another app.
- The control panel must **not appear in the recording**. Implementation: Document
  Picture-in-Picture window + `getDisplayMedia({ selfBrowserSurface: 'exclude',
  preferCurrentTab: false, surfaceSwitching: 'exclude' })`. Chromium excludes the PiP window from
  capture (currently Windows-only); on other platforms fall back to a compact overlay plus a
  post-record crop of the panel region. This limitation is documented in the UI.
- Screen, webcam and audio are recorded as separate sources so they stay independently editable.

## Editing

### Auto-zoom and cursor

- Generate zoom keyframes from mouse movement and clicks; clicks are stronger signals.
- Zoom smoothly in, hold on the action, and return to 1:1. User can adjust or delete keyframes.
- Replace the captured cursor with a styled cursor: size, color, shadow, smoothing, click pulse.
- Optional motion blur on fast cursor/layer movement.

### Canvas and backgrounds

- Gradient, solid, image, animated and video backgrounds.
- Padding, rounded corners and drop shadow around the screen recording.
- Webcam as a separate layer with a rounded mask, shadow and position presets.

### Webcam background removal

- On-device person segmentation (virtual green screen) with a confidence matte.
- Toggle on/off per clip; refine edge softness and spill; no upload.

### Subtitles

- Transcribe the timeline audio in-browser with Whisper (WebGPU when available).
- Word-level timing; editable text, timing, style and position.
- Captions remain a normal track that can be split, shifted and exported burned-in.

### Timeline

- One timeline with video and audio sections.
- Unlimited stacked tracks: new video tracks grow **upward**, new audio tracks grow **downward**.
- Screen and webcam are separate clips on separate tracks by default.
- Clips: drag to move, trim either edge, split/cut at the playhead (video and audio).
- Audio: volume plus fade in/out. Video: fade from/to black.
- One smooth crossfade transition between adjacent clips (`crossfade(prev, next)`).
- Selection, snapping to playhead/clip edges, keyboard shortcuts, undo/redo.

### Direct manipulation

- Drag, resize and transform the selected clip directly in the preview with handles.
- Transform is center-anchored with optional scale/position keyframes.
- Snapping guides and aspect-ratio lock with Shift.

## Export

- Export MP4 (H.264 + AAC) using WebCodecs hardware encoding and mediabunny muxing.
- Deterministic offline render: every frame is composited at its exact timestamp, independent of
  real-time playback performance.
- Progress, cancel, estimated time and output size. Stream to OPFS for long exports.
- Fallback to ffmpeg.wasm for codecs/containers the browser cannot handle, clearly labelled slower.

## Performance and quality

- 60 fps preview at 1080p on a modern laptop; UI interactions stay fluid under load.
- No dropped frames in the exported file.
- Startup under 2 s on a warm cache; editor shell interactive before media loads.
- Local-first: media never leaves the device. No account required to edit or export.

## Non-goals (v1)

- Multi-user collaboration, cloud rendering, mobile recording/editing.
- Full NLE features: 3D, masks with bezier editing, color grading scopes, multicam.
- Arbitrary plugin ecosystem. Keep the core small and fast.
- Safari/Firefox at feature parity. They may render and edit; recording/export support is best-effort.

## Acceptance criteria

1. A 60 s demo can be recorded, auto-zoomed, captioned and exported to a playable 1080p MP4 without
   any network request carrying media.
2. Preview holds 60 fps with two video layers, captions and a background on a 2021 MacBook Pro.
3. The floating panel is absent from the exported video on supported platforms; the limitation is
   explained elsewhere.
4. Timeline supports 8+ stacked tracks, split/trim/fades on both clip types, and undo/redo of every
   edit.
5. Export produces H.264/AAC MP4 with correct duration, audio sync within one frame, and progress
   reporting.
6. `pnpm typecheck && pnpm lint && pnpm test && pnpm build` is green on every commit.

## Browser support

| Browser            | Editor | Record                                             | MP4 export                 |
| ------------------ | ------ | -------------------------------------------------- | -------------------------- |
| Chrome / Edge 130+ | Full   | Full                                               | Full (H.264 hardware)      |
| Firefox 151+       | Full   | Partial (PiP panel may be captured)                | Partial (codec dependent)  |
| Safari 26+         | Full   | Partial (no Document PiP, tab/system audio limits) | Partial (WebCodecs limits) |

The app detects capabilities and explains what is missing. It never produces a corrupt file.
