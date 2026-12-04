# S1 — Preview + Rune validation spike (throwaway)

Validates the preview hot path at Rune rev `c48ab3926e9bd93f8ed19b64aca6011b57124dd2`:
FFmpeg decode → NV12 planes → `NativeSurface` (uploaded by Rune's GPU importer) → window,
plus a floating HUD window and Rune's headless harness.

This crate is its own Cargo workspace (`[workspace]` in `Cargo.toml`), so it is never part of
the release workspace. Delete it once §10 records the verdict.

## Run

```sh
# Any file FFmpeg can open; everything is local and CPU-decoded in this spike.
cargo run --release -- --media /path/to/1080p60.mp4 --exit-after 10
cargo run --release -- --media /path/to/4k30.mp4 --exit-after 10 --hud

# Decode/scrub bench without opening a window.
cargo run --release -- --bench --media /path/to/1080p60.mp4
```

Headless (debug builds include Rune's tooling; release needs `rune/tooling`):

```sh
cargo run -q -- --media clip.mp4 --snap target/s1-snap.png --at 0.2 --window main
cargo run -q -- --media clip.mp4 --tree target/s1-tree.json --window main
cargo run -q -- --media clip.mp4 --script scripts/toggle.json --frames 24 --strip target/s1-strip.png --window main
cargo test
```

`scripts/headless.sh` runs all three checks and `cargo test`.

## Test media

```sh
mkdir -p /tmp/ezdit-spike && cd /tmp/ezdit-spike
ffmpeg -y -f lavfi -i testsrc2=size=1920x1080:rate=60 -t 12 \
  -c:v libx264 -preset ultrafast -g 30 -keyint_min 30 -sc_threshold 0 -b:v 12M \
  -pix_fmt yuv420p 1080p60-h264.mp4
ffmpeg -y -f lavfi -i testsrc2=size=3840x2160:rate=30 -t 10 \
  -c:v libx265 -preset ultrafast -x265-params log-level=error -g 30 \
  -pix_fmt yuv420p 4k30-hevc.mp4
```

## Findings (Linux, 16-core dev box, software decode)

- 1080p60 H.264: 591 fps decode, 1.69 ms/frame (≈10% of one core at 60 fps); scrub p50 29.5 ms.
- Live 1080p60 window: 60.0 fps pushed, decode 4–8 ms/frame (≈25–50% of one core while compositing).
- 4K30 HEVC: 45 fps decode, 22 ms/frame; 30 fps playback holds, scrub p50 ≈395 ms on the CPU.
- `ffmpeg-next` 9.1 exposes no hwaccel API. Hardware decode needs `rsmpeg`/FFI (or dmabuf import);
  until then 4K scrubbing cannot meet the 50 ms budget — flag for T5.1.
- A HUD borderless `always_on_top` window works on Wayland and X11; Wayland ignores the requested
  position (compositor policy). Click-through HUDs need `App::overlay` (wlr-layer-shell).
