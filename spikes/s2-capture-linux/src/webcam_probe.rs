//! `nokhwa` 0.10.11 evaluation: enumerate, open V4L2, measure capture fps and
//! decode one frame to RGB. Reports whether the crate is a viable webcam path.

use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use nokhwa::{
    Camera,
    pixel_format::RgbFormat,
    utils::{CameraIndex, RequestedFormat, RequestedFormatType},
};

pub fn run(device: u32, seconds: u64) -> Result<()> {
    let cameras =
        nokhwa::query(nokhwa::utils::ApiBackend::Auto).context("nokhwa device query failed")?;
    println!("nokhwa cameras: {}", cameras.len());
    for camera in &cameras {
        println!("  {camera:?}");
    }

    let format = RequestedFormat::new::<RgbFormat>(RequestedFormatType::AbsoluteHighestFrameRate);
    let mut camera =
        Camera::new(CameraIndex::Index(device), format).context("opening webcam via nokhwa")?;
    println!(
        "opened camera {device}: backend={:?} format={:?} resolution={:?} fps={}",
        camera.backend(),
        camera.frame_format(),
        camera.resolution(),
        camera.frame_rate()
    );

    camera.open_stream().context("opening nokhwa stream")?;
    let start = Instant::now();
    let deadline = start + Duration::from_secs(seconds);
    let mut frames = 0u64;
    let mut decoded_len = 0usize;
    let mut max_gap = Duration::ZERO;
    let mut last = Instant::now();

    while Instant::now() < deadline {
        let frame = camera.frame().context("reading webcam frame")?;
        frames += 1;
        let now = Instant::now();
        max_gap = max_gap.max(now - last);
        last = now;
        if frames == 1 {
            match frame.decode_image::<RgbFormat>() {
                Ok(image) => decoded_len = image.len(),
                Err(err) => println!("decode_image(RGB) failed: {err}"),
            }
        }
    }
    camera.stop_stream().ok();

    let elapsed = start.elapsed().as_secs_f64();
    println!(
        "webcam: frames={frames} elapsed={elapsed:.3}s fps={:.2} max_gap={:.1}ms rgb_bytes={decoded_len}",
        frames as f64 / elapsed,
        max_gap.as_secs_f64() * 1000.0
    );
    Ok(())
}
