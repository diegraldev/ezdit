# S2-M spike: ScreenCaptureKit → fragmented MP4

Throwaway spike for card **T0.4 / S2-M**. It proves the macOS capture path before
`ezdit-capture` is written: ScreenCaptureKit video + system audio + microphone,
our own windows excluded, hardware H.264/AAC into a **fragmented** MP4, with an
A/V drift measurement.

**Pass criteria:** A/V drift < 40 ms over 30 s, and the file stays playable when
the process is killed.

## Status: which part ran where

| Part                                                | Where it is verified                                                                                       |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| CLI, capture plan, A/V drift maths, MP4 box scanner | `cargo test` on Linux and macOS                                                                            |
| macOS capture + encoder code                        | type-checked on Linux with `cargo check --target aarch64-apple-darwin`, **runtime validation needs a Mac** |
| 30 s capture, permissions, drift, kill survival     | needs a Mac with a display (see recipe below)                                                              |

Everything in `src/macos/` is behind `target_os = "macos"`; nothing macOS-only
leaks into the Linux build.

## Layout

```
src/lib.rs        modules, platform-independent core
src/main.rs       thin CLI wrapper
src/cli.rs        argument parsing (tested)
src/plan.rs       display size -> capture/encode plan (tested)
src/metrics.rs    A/V drift accumulator (tested)
src/fragment.rs   ISO-BMFF top-level box scanner (tested)
src/report.rs     console verdicts (tested)
src/macos/        ScreenCaptureKit + AVAssetWriter FFI (macOS only)
```

## Hardware recipe

Requirements: macOS 13 or newer (system audio), macOS 15 for microphone capture,
Xcode command-line tools (`xcode-select --install`), an attached display.
`MACOSX_DEPLOYMENT_TARGET=12.3` is set in `.cargo/config.toml` because Rust's
default 10.12 target cannot load the ScreenCaptureKit Swift runtime.

1. Grant Screen Recording: **System Settings → Privacy & Security → Screen &
   System Audio Recording**, enable your terminal, then **restart the terminal**.
   On macOS 15 also grant **Microphone** to the terminal.
2. Run from the repo root:

   ```bash
   cd spikes/s2-capture-macos
   cargo test                                  # 32 tests, no capture
   cargo run --release -- --duration 30 --out /tmp/s2m.mp4
   cargo run --release -- validate /tmp/s2m.mp4
   ```

   Expected tail:

   ```
   A/V sync
     video        : 1798 frames over 29.983 s
     audio        : 1406 buffers over 29.982 s
     drift        : +1.2 ms over 30.0 s
     verdict      : PASS (budget 40 ms)
   MP4 structure
     ftyp/moov/mvex: yes/yes/yes
     fragments    : 29 moof, 29 complete moof+mdat pairs
     verdict      : PASS - fragmented, playable prefix survives a kill
   ```

3. Kill test (the point of fragmented MP4). Keep the recording running past a few
   fragment boundaries, then `SIGKILL` it:

   ```bash
   cargo run --release -- --duration 120 --out /tmp/killed.mp4 &
   sleep 30
   kill -9 %1
   cargo run --release -- validate /tmp/killed.mp4
   ```

   The file still opens in QuickTime/VLC and `validate` reports the complete
   fragments up to the truncation point.

4. Useful variants: `--list` (displays/windows), `--display <id>`, `--fps 30`,
   `--no-mic`.

Paste the two verdicts plus the drift number into the T0.4 PR when you run it.

### Cross-checking the macOS code from Linux

```bash
rustup target add aarch64-apple-darwin
cargo check --target aarch64-apple-darwin
cargo clippy --target aarch64-apple-darwin --all-targets -- -D warnings
```

This type-checks every ScreenCaptureKit and AVFoundation call without a Mac.

## What the spike does

- `SCShareableContent.getShareableContentWithCompletionHandler` → first display
  (or `--display`), `SCContentFilter.initWithDisplay:excludingWindows:` with
  every window owned by this process's pid.
- `SCStreamConfiguration`: 60 fps minimum interval, `420v` (encoder-native NV12),
  cursor on, system audio 48 kHz stereo, `excludesCurrentProcessAudio`,
  `captureMicrophone` on macOS 15+.
- One `SCStreamOutput` object registered for `Screen`, `Audio` and `Microphone`.
- `AVAssetWriter` (`AVFileTypeMPEG4`), H.264 video at a resolution-scaled
  bitrate, AAC audio (system audio track + mic track), and
  `movieFragmentInterval = 1 s` — the fragmented-MP4 switch.
- A/V drift = difference between the video and system-audio media spans, both
  time-stamped by ScreenCaptureKit on the same host clock.
- `--duration` sleeps are only a wall clock; all measurements come from sample
  timestamps.

## Known gaps (deliberate for a spike)

- Video sample buffers are appended directly; the production port should use a
  `AVAssetWriterInputPixelBufferAdaptor` with a reused pool, and a dedicated
  encoder queue + `readyForMoreMediaData` back-pressure instead of dropping.
- Microphone is a separate AAC track, not mixed with system audio. Mixing and
  resampling belong in `ezdit-audio`.
- Microphone through ScreenCaptureKit needs macOS 15; macOS 13/14 would use
  `AVCaptureAudioDataOutput` for the mic in production.
- The writer is created on the main thread and then only touched from
  ScreenCaptureKit's serial sample queue. AVFoundation tolerates that under
  serial access, but production should own an encoder thread and hand frames
  over a bounded channel with back-pressure.
- No cursor metadata yet: SCK `showsCursor` burns the cursor into frames. The
  T2.5M card must record `SCStreamFrameInfo`/cursor positions separately if we
  keep the styled-cursor feature.
- No HEVC/ProRes, no multi-display spanning, no pause/resume.
- The binary is unsigned; TCC prompts on every rebuilt binary in some setups.

## `scap` / `nokhwa` evaluation

See `FINDINGS.md`; the short version is that `scap` is not used (stale, no audio,
no fragmented-MP4 writer) and `nokhwa` is irrelevant to screen capture but remains
a candidate for the webcam stream (T2.5M).
