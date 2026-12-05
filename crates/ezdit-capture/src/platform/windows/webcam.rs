//! Webcam capture through nokhwa.
//!
//! nokhwa already normalises the camera backends on every OS, so the Windows backend only has to
//! pick the first device, decode to RGBA and stamp frames on the capture clock. The session still
//! records the webcam as its own asset, so a missing camera never blocks screen capture.

use crate::{AssetKind, CaptureError, CapturedFrame};
use nokhwa::Camera;
use nokhwa::pixel_format::RgbAFormat;
use nokhwa::utils::{CameraIndex, RequestedFormat, RequestedFormatType};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Sender;
use std::time::{Duration, Instant};

/// Captures webcam frames until the stop flag is raised.
pub(crate) fn run(
    frame_rate: f64,
    origin_qpc: f64,
    sink: crate::platform_windows::SharedSink,
    stop: Arc<AtomicBool>,
    ready: Sender<Result<(), CaptureError>>,
) {
    let requested =
        RequestedFormat::new::<RgbAFormat>(RequestedFormatType::AbsoluteHighestFrameRate);
    let mut camera = match Camera::new(CameraIndex::Index(0), requested) {
        Ok(camera) => camera,
        Err(error) => {
            let _ = ready.send(Err(CaptureError::Start {
                message: format!(
                    "the webcam could not be opened: {error}. Pick another camera, or turn the \
                     webcam off and record the screen only."
                ),
            }));
            return;
        }
    };
    if let Err(error) = camera.open_stream() {
        let _ = ready.send(Err(CaptureError::Start {
            message: format!(
                "the webcam stream could not start: {error}. Close other apps using the camera and \
                 try again."
            ),
        }));
        return;
    }
    let _ = ready.send(Ok(()));

    let interval = Duration::from_secs_f64(1.0 / frame_rate.clamp(1.0, 120.0));
    let mut last_sent: Option<Instant> = None;
    let mut skipped = 0_u64;
    while !stop.load(Ordering::Relaxed) {
        let buffer = match camera.frame() {
            Ok(buffer) => buffer,
            Err(error) => {
                tracing::warn!(%error, "webcam frame skipped");
                std::thread::sleep(Duration::from_millis(10));
                continue;
            }
        };
        if last_sent.is_some_and(|last| last.elapsed() < interval) {
            skipped += 1;
            continue;
        }
        last_sent = Some(Instant::now());
        let decoded = match buffer.decode_image::<RgbAFormat>() {
            Ok(decoded) => decoded,
            Err(error) => {
                tracing::warn!(%error, "webcam frame could not be converted to RGBA");
                continue;
            }
        };
        let width = decoded.width();
        let height = decoded.height();
        let Some(timestamp) = crate::platform_windows::qpc_seconds() else {
            tracing::error!("the performance counter became unavailable; stopping the webcam");
            break;
        };
        crate::platform_windows::deliver(
            &sink,
            CapturedFrame {
                timestamp: (timestamp - origin_qpc).max(0.0),
                kind: AssetKind::Webcam,
                width,
                height,
                rgba: decoded.into_raw(),
            },
        );
    }
    let _ = camera.stop_stream();
    tracing::info!("webcam capture stopped ({skipped} frames paced out)");
}
