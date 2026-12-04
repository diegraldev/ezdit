# Spike S3 — export pipeline (throwaway)

Offscreen **wgpu** scene at 1080p60 → WGSL compute R'G'B'→**NV12** (BT.709 limited
range) → **triple-buffered async readback** → **FFmpeg H.264** → **MP4**.

This validates the export architecture planned for `crates/ezdit-export`: one GPU
device renders without a window, conversion happens on the GPU, three staging
slots keep the encoder fed, and FFmpeg muxes a normal MP4.

## Run

```bash
cd spikes/s3-export
cargo run --release -- --frames 600 --encoder auto --out s3.mp4
```

Options: `--frames`, `--fps`, `--width`, `--height`, `--encoder`
(`auto`, `h264_nvenc`, `h264_vaapi`, `h264_vulkan`, `h264_videotoolbox`,
`h264_qsv`, `h264_amf`, `libopenh264`), `--out`, `--dump-first`.
`auto` probes hardware encoders in platform order and falls back to OpenH264.
The process exits non-zero below 1× realtime.

Requirements: FFmpeg 7+ with `h264_nvenc` (or another hardware encoder) and
`libopenh264`, a Vulkan/Metal/DX12 adapter, and `ffprobe` on `PATH`.

## Pipeline

1. **Scene** (`shaders/scene.wgsl`): 1920×1080 `Rgba8Unorm` render target with a
   UI-like scene (gradients, window chrome, coloured rows, moving cursor,
   checkerboard) — a stand-in for the real compositor.
2. **Convert** (`shaders/convert_y.wgsl`, `convert_uv.wgsl`): full-res luma and
   half-res 2×2 box chroma written **packed into u32 words in one NV12 storage
   buffer** (4 Y per word, U0V0U1V1 per word). Single-channel 8-bit storage
   textures are not writable in WebGPU, and RGBA storage + CPU stripping was
   ~8× slower (0.63× realtime).
3. **Readback**: `copy_buffer_to_buffer` into one of three `MAP_READ` staging
   buffers, `map_async`, then one `memcpy` into a pooled frame buffer. Three
   slots are always in flight so mapping, encoding and submission overlap.
4. **Encode** (`src/encoder.rs`): a writer thread pipes tight NV12 to an
   `ffmpeg` child; recycled buffers return on a channel. MP4 is muxed with
   `+faststart`.

## Measured (Fedora 44, RTX 3070 Laptop, Vulkan, FFmpeg 8.1.3, release)

| encoder                  | 600 frames @ 60 fps | realtime  | readback p95 |
| ------------------------ | ------------------- | --------- | ------------ |
| `h264_nvenc` (hardware)  | 1.88 s              | **5.33×** | 4.8 ms       |
| `libopenh264` (software) | 2.38 s              | **4.20×** | 7.5 ms       |

Pass criteria: ≥3× hardware, ≥1× OpenH264 — both met. Output verified with
`ffprobe` (H.264, yuv420p, 1920×1080, 60/1, 600 frames) and by decoding a frame
back to PNG; raw NV12 (`--dump-first`) matches the decoded MP4.

## Known gaps

- Talks to the `ffmpeg` **CLI**, not `ffmpeg-next`. The documented FFmpeg
  binding path (dynamic LGPL link) is still unvalidated; the encode/mux flags
  port one-to-one.
- The local FFmpeg build is GPL (x264 present). The spike only _selects_
  `h264_nvenc` / `libopenh264`; the shipped app must link an LGPL-only FFmpeg.
- VAAPI upload, macOS VideoToolbox and Windows encoders are coded but not
  exercised here; they need the respective runners.
