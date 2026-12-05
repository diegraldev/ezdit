# Product

## Vision

**ezdit** makes a polished software demo in minutes. It is a native desktop video editor focused on
the screen-recording workflow: record once, get an auto-zoomed, captioned, beautifully framed video
ready for X, YouTube or a changelog.

The reference feel is Screen Studio / OpenScreen / Recordly. The difference: a native app with
hardware capture and encoding, local models, no uploads, no watermarks and no account.

## Target user

Developers, designers and founders recording product demos, bug reports, changelogs and launch
videos. They want good defaults, not a professional NLE. Their machine is a recent laptop with a
high-DPI display running macOS, Windows or Linux.

They expect a desktop app: launch it from the dock or menu, grant the OS permissions once, record
another app, and get an MP4 in a project folder they own.

## Recording

- Capture the full desktop or a single window, plus webcam, microphone and system audio.
- Show a compact floating control panel (timer, stop, pause, mic/cam toggles) that stays above other
  windows while the user demonstrates another app.
- The control panel must **not appear in the recording**. Windows and macOS exclude the HUD window
  from capture at the OS level; Linux compositors have no portable exclusion, so the HUD collapses
  to a dot and its rect is masked in the edit. The UI states which mode is active.
- Screen, webcam, mic and system audio are recorded as separate sources so they stay independently
  editable.
- Writes are incremental and crash-tolerant; a 30-minute take never needs to fit in RAM.
- Pressing pause or stopping is possible from a global hotkey, even while another app is focused.

## Editing

### Auto-zoom and cursor

- Generate zoom keyframes from mouse movement and clicks; clicks are stronger signals.
- Zoom smoothly in, hold on the action, and return to 1:1. The user can adjust or delete keyframes.
- Replace the captured cursor with a styled cursor: size, color, shadow, smoothing, click pulse.
- Optional motion blur on fast cursor/layer movement.
- Auto-zoom is one undoable action; manual zoom blocks are never modified by regeneration.

### Canvas and backgrounds

- Gradient, solid, image, animated and video backgrounds.
- Padding, rounded corners and drop shadow around the screen recording.
- Webcam as a separate layer with a rounded mask, shadow and position presets.

### Webcam background removal

- On-device person segmentation (virtual green screen) with a confidence matte.
- Toggle on/off per clip; refine edge softness and spill; nothing is uploaded.
- A missing mask renders the unmasked frame rather than stalling the preview.

### Subtitles

- Transcribe the timeline audio locally with Whisper; models download once and are verified.
- Word-level timing; editable text, timing, style and position.
- Captions remain a normal track that can be split, shifted and exported burned-in.

### Timeline

- One timeline with video and audio sections.
- Unlimited stacked tracks: new video tracks grow **upward**, new audio tracks grow **downward**.
- Screen and webcam are separate clips on separate tracks by default.
- Clips: drag to move, trim either edge, split/cut at the playhead (video and audio).
- Audio: volume plus fade in/out. Video: fade from/to black.
- One smooth crossfade transition between adjacent clips.
- Selection, snapping to playhead/clip edges, keyboard shortcuts, undo/redo of every edit.

### Direct manipulation

- Drag, resize and transform the selected clip directly in the preview with handles.
- Transform is center-anchored with optional scale/position keyframes.
- Snapping guides and aspect-ratio lock with Shift.

## Export

- Export MP4 (H.264 or HEVC) using the platform hardware encoder; VP9/AV1 WebM where available.
- Deterministic offline render: every frame is composited at its exact timestamp, independent of
  real-time playback performance.
- Progress, cancel, estimated time and output size. Long exports stream to scratch files and are
  atomically renamed on success.
- The exported file matches the preview exactly (same scene, same effects, same captions).

## Performance and quality

- 60 fps preview at 1080p on a modern laptop; UI interactions stay fluid under load.
- No dropped frames in the exported file.
- Cold start to an interactive window under 500 ms on a warm cache.
- Local-first: media, telemetry and models never leave the device. No account is required to edit or
  export.
- Idle CPU is near zero; the app redraws only while playing, animating or handling input.

## Non-goals (v1)

- Multi-user collaboration, cloud rendering, mobile recording/editing.
- Full NLE features: 3D, masks with bezier editing, color grading scopes, multicam.
- Arbitrary plugin ecosystem. Keep the core small and fast.
- Guaranteed parity on unsupported Linux compositors or GPUs without Vulkan/Metal/DX12.
- Signed installers and auto-update. Both are optional follow-ups; unsigned GitHub Releases are the
  shipping channel.

## Acceptance criteria

1. A 60 s demo can be recorded, auto-zoomed, captioned and exported to a playable 1080p MP4 without
   any network request carrying media.
2. Preview holds 60 fps with two video layers, captions and a background on a 2021 MacBook Pro
   (and equivalent Windows/Linux hardware).
3. The floating panel is absent from the exported video on Windows and macOS; on Linux its rect is
   masked and the limitation is explained.
4. Timeline supports 8+ stacked tracks, split/trim/fades on both clip types, and undo/redo of every
   edit.
5. Export produces H.264/AAC MP4 (or HEVC where selected) with correct duration, audio sync within
   one frame, and progress reporting.
6. `cargo fmt --all --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
   `cargo nextest run --workspace` and `cargo deny check` are green on every commit.
7. Installers for macOS, Windows and Linux install, launch, record, edit and export (Gate G2).

## Platform support

| Platform            | Record                                        | Edit | MP4 export                          |
| ------------------- | --------------------------------------------- | ---- | ----------------------------------- |
| macOS 13+           | Full (ScreenCaptureKit)                       | Full | H.264/HEVC (VideoToolbox)           |
| Windows 10/11       | Full (Windows Graphics Capture + WASAPI loop) | Full | H.264/HEVC (Media Foundation)       |
| Linux Wayland/X11   | Full (portal + PipeWire)                      | Full | H.264/HEVC/VP9/AV1 (VAAPI or software) |

The app detects capabilities and explains what is missing. It never produces a corrupt file.
