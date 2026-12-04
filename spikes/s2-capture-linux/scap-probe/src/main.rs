//! Isolated evaluation of `scap` 0.0.8 on Linux (T0.4 / S2-L).
//!
//! `scap` 0.1.0-beta.1 was tried first and fails at the same `libspa` 0.8
//! `spa_pod_builder` bindings, so this probe pins the published 0.0.8.
//!
//! Reports target enumeration, negotiated format, achieved fps and whether the
//! public frame API exposes absolute cursor metadata. Run:
//! `cargo run --release -- [seconds]`.
//!
//! This crate deliberately has its own `[workspace]`: scap pins pipewire 0.8,
//! the main spike uses pipewire 0.10, and Cargo forbids both `pipewire-0.3`
//! links in one graph.

use std::time::{Duration, Instant, SystemTime};

use scap::{
    capturer::{Capturer, Options},
    frame::{Frame, VideoFrame},
};

fn main() -> anyhow::Result<()> {
    let seconds: u64 = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(10);

    println!("scap supported: {}", scap::is_supported());
    if !scap::is_supported() {
        anyhow::bail!("scap reports no support");
    }
    println!(
        "scap has_permission (pre-request): {}",
        scap::has_permission()
    );
    if !scap::has_permission() && !scap::request_permission() {
        anyhow::bail!("scap permission denied");
    }

    let targets = scap::get_all_targets();
    println!("targets: {}", targets.len());
    for target in &targets {
        println!("  {target:?}");
    }

    let options = Options {
        fps: 60,
        show_cursor: true,
        show_highlight: false,
        output_type: scap::frame::FrameType::BGRAFrame,
        output_resolution: scap::capturer::Resolution::Captured,
        ..Default::default()
    };

    let mut capturer = Capturer::build(options)?;
    let size = capturer.get_output_frame_size();
    println!("requested 60 fps BGRA, output size {size:?}");

    capturer.start_capture();
    let start = Instant::now();
    let mut frames: u64 = 0;
    let mut first_pts: Option<SystemTime> = None;
    let mut last_pts: Option<SystemTime> = None;
    let mut bytes: u64 = 0;
    let mut cursor_api_fields = false;

    while start.elapsed() < Duration::from_secs(seconds) {
        match capturer.get_next_frame() {
            Ok(Frame::Video(video)) => {
                frames += 1;
                let (pts, len) = match &video {
                    VideoFrame::BGRA(f) => (f.display_time, f.data.len()),
                    VideoFrame::BGR0(f) => (f.display_time, f.data.len()),
                    VideoFrame::RGB(f) => (f.display_time, f.data.len()),
                    VideoFrame::RGBx(f) => (f.display_time, f.data.len()),
                    VideoFrame::XBGR(f) => (f.display_time, f.data.len()),
                    VideoFrame::BGRx(f) => (f.display_time, f.data.len()),
                    VideoFrame::YUVFrame(f) => (
                        f.display_time,
                        f.luminance_bytes.len() + f.chrominance_bytes.len(),
                    ),
                };
                bytes += len as u64;
                first_pts.get_or_insert(pts);
                last_pts = Some(pts);
                // scap 0.1.0-beta.1 has no cursor position/visibility on any
                // frame variant; cursor_mode is embedded or hidden only.
                cursor_api_fields = false;
            }
            Ok(Frame::Audio(_)) => {}
            Err(err) => {
                eprintln!("capture channel closed: {err}");
                break;
            }
        }
    }
    capturer.stop_capture();

    let elapsed = start.elapsed().as_secs_f64();
    println!(
        "frames={frames} elapsed={elapsed:.3}s fps={:.2}",
        frames as f64 / elapsed
    );
    println!("data={:.1} MiB", bytes as f64 / (1024.0 * 1024.0));
    if let (Some(first), Some(last)) = (first_pts, last_pts) {
        if let Ok(span) = last.duration_since(first) {
            println!("frame pts span={:.3}s", span.as_secs_f64());
        }
    }
    println!("frame API exposes cursor position: {cursor_api_fields}");
    println!(
        "note: cursor can only be embedded or hidden; absolute positions need our own \
         PipeWire consumer with CursorMode::METADATA"
    );
    Ok(())
}
