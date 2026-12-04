# S2-L Linux capture spike (T0.4)

Throwaway code evaluating ezdit's Linux recording path: xdg-desktop-portal
ScreenCast → PipeWire (cursor metadata) → raw BGRx → FFmpeg `h264_nvenc` →
fragmented MP4, with `pulse` system-audio + mic and evdev clicks. `scap` and
`nokhwa` are evaluated too. Deleted at T5.2.

## Run

```bash
cd spikes/s2-capture-linux
cargo run --release -- probe          # env, portal cursor modes, cameras, evdev, encoders
cargo run --release -- record --seconds 30 --out /tmp/cap.mp4
cargo run --release -- ffprobe /tmp/cap.mp4
cargo run --release -- webcam --device 0 --seconds 3
cargo run --release -- evdev --seconds 10
```

`record` shows the portal picker. On niri this spike also carries two throwaway
helpers used to drive the picker headlessly: `poke --x PX --y PY` (click) and
`wiggle --seconds N` (move the pointer in a circle to generate screen damage).
They use `/dev/uinput`; the app never synthesises input.

Layout: `src/portal_capture.rs` (portal + PipeWire + cursor metadata + FFmpeg),
`src/evdev_monitor.rs`, `src/webcam_probe.rs`, `src/probe.rs`, `src/uinput_poke.rs`.
`src/main.rs` parses the tiny CLI.

`scap-probe/` is a separate workspace crate: both scap 0.0.8 and 0.1.0-beta.1
pin pipewire 0.8 while this crate uses 0.10, and Cargo forbids two
`links = "pipewire-0.3"` packages in one graph.

## Path notes

- Cursor mode `METADATA` is negotiated; `SPA_META_Cursor` positions are made
  absolute by adding the portal stream origin. Presses come from evdev.
- niri exports the screencast as **DMA-BUF** (`spa_data.data() == null`,
  `maxsize == 0`). This spike maps the dmabuf fd with `mmap` (modifier 0 is
  linear) to read BGRx pixels on the CPU. A production capture engine should
  import the dmabuf into wgpu/EGL instead of copying through the CPU.
- Requesting `SPA_DATA_MemPtr`/`MemFd` via `SPA_PARAM_Buffers` is rejected by
  the niri screencast adapter (`error alloc buffers: Invalid argument`), so
  there is no shm fallback on this desktop.
- niri is damage-driven: a static screen yields very few real frames; FFmpeg is
  fed at CFR 60 by duplicating the last frame. The stats sidecar reports real
  frames and duplicates.
- `-t <seconds>` caps FFmpeg output so live `pulse` inputs do not keep the
  file growing forever after the video ends; `-shortest` trims the audio tail.

## Measured on this machine (niri 25, PipeWire 1.6.11, RTX 3070, 1920×1080)

| Check                               | Result                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------- |
| Portal cursor modes                 | `0b111` (hidden + embedded + metadata)                                             |
| `SPA_META_Cursor` samples           | **0** — niri advertises metadata but emits no cursor meta                          |
| evdev devices / `input` group       | 18 devices visible, user in `input`                                                |
| Uncapped capture (`--no-write`)     | 441 real frames / 9.95 s ≈ **44 fps**                                              |
| Encode test, 10 s, audio + motion   | 416 real + 178 duplicated frames, 57 fps output                                    |
| A/V drift over 10 s (`-shortest`)   | **+9.7 ms**                                                                        |
| Fragmented MP4 after SIGKILL at 7 s | **6.0 s decodable**, ffprobe clean                                                 |
| `nokhwa` 720p MJPEG                 | 7.8 fps (native `v4l2-ctl` same camera ≈ 9.8 fps)                                  |
| `scap` 0.0.8 / 0.1.0-beta.1         | **does not compile**: libspa 0.8 bindings vs PipeWire 1.6 `spa_pod_builder` fields |

Hardware encode used `h264_nvenc`; `libopenh264`/`libx264` are available as
software fallbacks. `scap` was tested in `scap-probe/` and fails before linking,
so its runtime behaviour could not be measured.

## Verdict

- **scap:** reject for now. It pins pipewire 0.8, fails to build against the
  PipeWire 1.6 headers, and its Linux frames are DMA-BUF (no mapping logic). Keep
  our own `ashpd` + `pipewire` trait.
- **nokhwa:** viable; use V4L2 directly or nokhwa's backend. Decode only the
  frames needed; 720p MJPEG is camera-limited here.
- **Cursor vision:** still needed as a fallback. Cursor metadata works on the
  portal in principle, but niri delivers no `SPA_META_Cursor`, so a compositor
  without metadata leaves no absolute pointer source.
- **Capture FPS:** damage-driven portal frames need CFR duplication or a
  VFR encoder path; the CPU BGRx pipe is the throughput ceiling. Production
  should import DMA-BUF into wgpu/EGL and encode NV12 (see T2.5L).
