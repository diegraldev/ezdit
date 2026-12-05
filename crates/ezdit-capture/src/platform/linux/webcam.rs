//! Webcam capture through `nokhwa`'s V4L2 backend.
//!
//! The camera runs on its own thread because `nokhwa::Camera` owns the V4L2 stream and blocks per
//! frame. Frames are decoded to RGBA and handed to the session sink with [`AssetKind::Webcam`].
//!
//! The crate builds `nokhwa` without its `decoding` feature (that pulls a C MJPEG decoder), so the
//! camera is asked for raw `YUYV`; cameras that only expose MJPEG report a readable error instead
//! of silently producing no frames.

use crate::{AssetKind, CaptureError, CapturedFrame, Clock, FrameSink};
use nokhwa::Camera;
use nokhwa::pixel_format::RgbAFormat;
use nokhwa::utils::{
    CameraFormat, CameraIndex, FrameFormat, RequestedFormat, RequestedFormatType, Resolution,
};
use std::sync::mpsc::{Receiver, Sender, TryRecvError, channel};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tracing::{debug, info, warn};

/// Preferred capture shape; 720p is enough for a webcam matte and keeps decode cheap.
const CAMERA_WIDTH: u32 = 1280;
const CAMERA_HEIGHT: u32 = 720;
/// How long `start` waits for the device to open.
const OPEN_TIMEOUT: Duration = Duration::from_secs(5);
/// Consecutive frame errors after which the camera is considered unplugged.
const MAX_FRAME_ERRORS: u32 = 30;

/// A webcam stream running on its own worker thread.
#[derive(Default)]
pub(crate) struct WebcamCapture {
    control: Option<(Sender<()>, std::thread::JoinHandle<()>)>,
}

impl WebcamCapture {
    /// Opens the camera and starts delivering frames into `sink`.
    ///
    /// # Errors
    ///
    /// Returns [`CaptureError::Start`] when the camera cannot be opened or the worker thread
    /// cannot be spawned.
    pub(crate) fn start(
        &mut self,
        device_id: Option<String>,
        frame_rate: f64,
        clock: Arc<dyn Clock>,
        sink: Arc<Mutex<FrameSink>>,
    ) -> Result<(), CaptureError> {
        if self.control.is_some() {
            return Ok(());
        }
        let (stop_tx, stop_rx) = channel::<()>();
        let (ready_tx, ready_rx) = channel::<Result<(), CaptureError>>();
        let handle = std::thread::Builder::new()
            .name("ezdit-webcam".to_owned())
            .spawn(move || run(device_id, frame_rate, clock, sink, stop_rx, ready_tx))
            .map_err(|error| CaptureError::Start {
                message: format!("the camera worker could not start: {error}"),
            })?;
        match ready_rx.recv_timeout(OPEN_TIMEOUT) {
            Ok(Ok(())) => {
                self.control = Some((stop_tx, handle));
                Ok(())
            }
            Ok(Err(error)) => {
                let _ = handle.join();
                Err(error)
            }
            Err(_) => {
                let _ = stop_tx.send(());
                let _ = handle.join();
                Err(CaptureError::Start {
                    message: "the camera did not start in time. Close other apps that use it and try again."
                        .to_owned(),
                })
            }
        }
    }

    /// Stops the worker and releases the camera.
    pub(crate) fn stop(&mut self) {
        if let Some((stop, handle)) = self.control.take() {
            let _ = stop.send(());
            let _ = handle.join();
        }
    }
}

impl Drop for WebcamCapture {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Camera thread entry point.
fn run(
    device_id: Option<String>,
    frame_rate: f64,
    clock: Arc<dyn Clock>,
    sink: Arc<Mutex<FrameSink>>,
    stop: Receiver<()>,
    ready: Sender<Result<(), CaptureError>>,
) {
    let fps = frame_rate.clamp(1.0, 60.0).round() as u32;
    let index = camera_index(device_id.as_deref());
    let format =
        RequestedFormat::new::<RgbAFormat>(RequestedFormatType::Closest(CameraFormat::new(
            Resolution::new(CAMERA_WIDTH, CAMERA_HEIGHT),
            FrameFormat::YUYV,
            fps,
        )));
    let mut camera = match Camera::new(index, format) {
        Ok(camera) => camera,
        Err(error) => {
            let _ = ready.send(Err(CaptureError::Start {
                message: format!(
                    "the camera could not be opened: {error}. Close other apps that use it, or record without the webcam."
                ),
            }));
            return;
        }
    };
    if let Err(error) = camera.open_stream() {
        let _ = ready.send(Err(CaptureError::Start {
            message: format!(
                "the camera stream could not start: {error}. Reconnect the camera or record without it."
            ),
        }));
        return;
    }
    info!(
        resolution = ?camera.resolution(),
        frame_rate = camera.frame_rate(),
        "camera opened"
    );
    let _ = ready.send(Ok(()));

    let mut errors = 0_u32;
    loop {
        match stop.try_recv() {
            Ok(()) | Err(TryRecvError::Disconnected) => break,
            Err(TryRecvError::Empty) => {}
        }
        let frame = match camera.frame() {
            Ok(frame) => {
                errors = 0;
                frame
            }
            Err(error) => {
                errors += 1;
                if errors >= MAX_FRAME_ERRORS {
                    warn!(%error, "the camera stopped delivering frames");
                    break;
                }
                debug!(%error, "camera frame read failed; retrying");
                std::thread::sleep(Duration::from_millis(33));
                continue;
            }
        };
        let image = match frame.decode_image::<RgbAFormat>() {
            Ok(image) => image,
            Err(error) => {
                warn!(%error, "the camera frame format could not be decoded; record without the webcam");
                break;
            }
        };
        let (width, height) = (image.width(), image.height());
        if width == 0 || height == 0 {
            continue;
        }
        let captured = CapturedFrame {
            timestamp: clock.now(),
            kind: AssetKind::Webcam,
            width,
            height,
            rgba: image.into_raw(),
        };
        if let Ok(mut sink) = sink.lock() {
            sink(captured);
        }
    }
    camera.stop_stream().ok();
    debug!("camera capture finished");
}

/// Parses a stored camera id into a `nokhwa` index, defaulting to the first camera.
fn camera_index(device_id: Option<&str>) -> CameraIndex {
    let index = device_id
        .map(str::trim)
        .filter(|id| !id.is_empty())
        .and_then(|id| id.parse::<u32>().ok())
        .unwrap_or(0);
    CameraIndex::Index(index)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_or_invalid_ids_fall_back_to_the_first_camera() {
        assert_eq!(camera_index(None), CameraIndex::Index(0));
        assert_eq!(camera_index(Some("  ")), CameraIndex::Index(0));
        assert_eq!(camera_index(Some("not-a-number")), CameraIndex::Index(0));
    }

    #[test]
    fn numeric_ids_are_kept() {
        assert_eq!(camera_index(Some("2")), CameraIndex::Index(2));
    }
}
