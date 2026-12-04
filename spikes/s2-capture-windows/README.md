# Spike S2-W — Windows capture (throwaway)

Answers the Windows half of task **T0.4 / S2**: 30 s of full-screen 60 fps **plus system audio and
microphone** into a hardware-encoded **fragmented MP4**, with the recorder's own HUD excluded from
the capture. It is not production code and is not part of the release build (it is its own Cargo
workspace, outside the root `Cargo.toml`).

## What it exercises

| Concern      | Implementation                                                                                                |
| ------------ | ------------------------------------------------------------------------------------------------------------- |
| Screen       | `Windows.Graphics.Capture` → `Direct3D11CaptureFramePool::CreateFreeThreaded` → D3D11 staging readback (BGRA) |
| System audio | WASAPI shared-mode **loopback** on the default render endpoint                                                |
| Microphone   | WASAPI shared-mode capture on the default capture endpoint                                                    |
| Mixing       | QPC-timestamped blocks placed on one stereo timeline (`src/mixdown.rs`)                                       |
| HUD          | Win32 popup + `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`                                              |
| Encode       | FFmpeg: `h264_nvenc` → `h264_qsv` → `h264_amf` → `h264_mf` → `libx264`; AAC 192 kb/s                          |
| Container    | MP4 with `movflags=frag_keyframe+empty_moov+default_base_moof` and 2 s GOPs                                   |

## Requirements

- Windows 10 2004+ or Windows 11 (WGC and `WDA_EXCLUDEFROMCAPTURE`).
- Rust 1.100 (`rust-toolchain.toml` at the repo root).
- FFmpeg 8 **development** libraries. With vcpkg:

  ```powershell
  vcpkg install ffmpeg:x64-windows
  $env:FFMPEG_DIR = "$env:VCPKG_INSTALLATION_ROOT\installed\x64-windows"
  ```
- A GPU with an H.264 encoder, or an FFmpeg build with `h264_mf`/`libx264`.

## Build and record (hardware validation)

```powershell
cd spikes\s2-capture-windows
cargo run --release --features ffmpeg -- --seconds 30 --out capture-windows.mp4
```

The encoder is chosen at startup and logged (`Video encoder: h264_nvenc`). Console output looks
like this (illustrative example — the numbers depend on your display, GPU and load):

```
── spike S2-W (Windows capture) ──────────────────────────────
file      capture-windows.mp4 (… bytes, 15 fragments, fragmented=true)
video     1795 frames, 59.8 fps captured, encoder h264_nvenc, 1876 packets
skipped   3 frames (pacing to 60 fps)
encoder   8.42 s wall time
av-sync PASS: drift 3.1 ms (limit ±40 ms), video 1795 frames/29.98 s (0 gaps), audio 1499 blocks/29.98 s (0 gaps)
verdict   PASS — drift <= 40 ms and the MP4 is fragmented
```

**Pass criteria** (from the card): `av-sync PASS` with drift under 40 ms over 30 s, and
`fragmented=true`.

### Kill test (fragmented MP4)

```powershell
# terminal 1 — record for a minute
cargo run --release --features ffmpeg -- --seconds 60 --out kill-test.mp4

# terminal 2 — after ~20 s, kill the process
taskkill /F /IM spike-capture-windows.exe

# inspect what survived (works on any OS)
cargo run --release --features ffmpeg -- --inspect kill-test.mp4
```

Expect `fragmented=true` and at least 8 complete fragments. `ffmpeg -v error -i kill-test.mp4 -f
null -` should decode everything up to the kill without errors.

### HUD exclusion

The HUD ("● REC — HUD excluded from capture") sits top-right. `--no-hud` disables it. While
recording, a screenshot taken with **Snipping Tool** shows the HUD, but the resulting MP4 must
**not** contain it — that is the `WDA_EXCLUDEFROMCAPTURE` check. The call result is logged; a
failure (older Windows, remote session) is reported as `HUD unavailable: …` and does not abort
the recording.

### Useful flags

```text
--seconds <SECS>   1..=600 (default 30)
--out <PATH>       output file (default capture-windows.mp4)
--fps <FPS>        1..=240 (default 60)
--display <INDEX>  zero-based monitor index
--encoder <NAME>   preferred FFmpeg encoder
--no-audio         skip WASAPI
--no-hud           skip the HUD
--inspect <PATH>   only scan an existing MP4 and print its boxes/fragments
```

## Checks that run without Windows hardware

```bash
cd spikes/s2-capture-windows
cargo test                 # config, A/V drift, PCM decode, mixdown, MP4 probe
cargo clippy --all-targets -- -D warnings
cargo check --target x86_64-pc-windows-msvc   # type-checks WGC/WASAPI/HUD code
cargo fmt --all --check
```

`cargo test --features ffmpeg` additionally type-checks the FFmpeg encoder/muxer and the recording
loop using non-Windows stand-ins for the Win32 modules.

## Known limitations (deliberate, spike only)

- Frames are read back to the CPU (staging texture) and converted with `swscale`; a production
  recorder should encode from the D3D11 texture or share it with the compositor. Expect the capture
  loop, not the encoder, to be the 60 fps limit on integrated GPUs.
- Timestamps are variable (`SystemRelativeTime` in µs), so the MP4 is VFR. A production pipeline
  would re-time to a constant rate.
- Monitor hot-plug / resolution changes are not handled mid-run (`FramePool::Recreate` is not called).
- Only the primary H.264 encoder that opens is used; there is no quality/bitrate UI.
