//! The macOS [`CaptureBackend`]: ScreenCaptureKit for screen and system audio, nokhwa for the
//! webcam.
//!
//! The camera is not part of the ScreenCaptureKit stream on purpose: recording it separately keeps
//! its aspect ratio untouched and lets the editor treat it as its own lane. Microphone capture stays
//! in the shared session (cpal) so every OS uses the same echo-cancellation path.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use nokhwa::Camera;
use nokhwa::pixel_format::RgbFormat;
use nokhwa::utils::{CameraIndex, RequestedFormat, RequestedFormatType};
use objc2::rc::Retained;
use objc2_screen_capture_kit::SCStream;

use crate::platform::macos::content;
use crate::platform::macos::output::{self, CaptureOutput, SharedAudioSlot, SharedFrameSink};
use crate::platform::macos::permissions::{Permission, camera_permission};
use crate::platform::macos::pixel::rgb_to_rgba;
use crate::platform::macos::{plan::CapturePlan, stream};
use crate::state::{Clock, SystemClock};
use crate::{
    AssetKind, AudioSink, CaptureBackend, CaptureError, CaptureRequest, CaptureSurfaceInfo,
    CapturedFrame, FrameSink,
};

/// Frame rate the webcam is read at; cameras rarely expose more and the editor only needs a talking
/// head.
const WEBCAM_FPS: u32 = 30;
/// How long the webcam thread waits between frames.
const WEBCAM_INTERVAL: Duration = Duration::from_millis(1_000 / WEBCAM_FPS as u64);

/// `SCStream` is documented as usable from any thread, but objc2's generated type is `!Send`.
struct SendStream(Retained<SCStream>);

// SAFETY: the wrapper only carries the stream to the session thread so `stop` can be called there;
// ScreenCaptureKit's start/stop/add-output methods are thread-safe.
unsafe impl Send for SendStream {}

/// A running webcam reader.
struct WebcamHandle {
    stop: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}

impl WebcamHandle {
    fn stop(mut self) {
        self.stop.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

/// The armed state of a take.
struct Running {
    stream: SendStream,
    output: Retained<CaptureOutput>,
    audio_enabled: bool,
    webcam: Option<WebcamHandle>,
}

/// ScreenCaptureKit capture for macOS 12.3 and newer.
pub struct MacCaptureBackend {
    clock: Arc<dyn Clock>,
    running: Option<Running>,
    warnings: Arc<Mutex<Vec<String>>>,
}

impl MacCaptureBackend {
    /// Creates a backend on the system monotonic clock.
    ///
    /// Timestamps must share the session's clock: pass the same `Arc<dyn Clock>` to
    /// [`RecordingSession`](crate::RecordingSession) and [`Self::with_clock`], otherwise the
    /// session's timeline offset does not line up with the captured frames.
    #[must_use]
    pub fn new() -> Self {
        Self {
            clock: Arc::new(SystemClock::new()),
            running: None,
            warnings: Arc::new(Mutex::new(Vec::new())),
        }
    }

    /// Replaces the capture clock, typically with the session's clock.
    #[must_use]
    pub fn with_clock(mut self, clock: Arc<dyn Clock>) -> Self {
        self.clock = clock;
        self
    }

    /// Takes the warnings collected by the webcam reader and the audio path.
    ///
    /// The recorder UI shows them next to the snapshot; a failed webcam must never discard an
    /// otherwise healthy screen take.
    pub fn drain_warnings(&mut self) -> Vec<String> {
        self.warnings
            .lock()
            .map(|mut warnings| std::mem::take(&mut *warnings))
            .unwrap_or_default()
    }

    /// Whether Screen Recording is granted for this app.
    #[must_use]
    pub fn screen_permission(&self) -> Permission {
        crate::platform::macos::permissions::screen_recording_permission()
    }

    /// Whether the webcam is allowed, for the recorder settings row.
    #[must_use]
    pub fn camera_permission(&self) -> Permission {
        camera_permission()
    }

    fn warn(&self, message: impl Into<String>) {
        let message = message.into();
        tracing::warn!(%message, "macOS capture warning");
        if let Ok(mut warnings) = self.warnings.lock() {
            warnings.push(message);
        }
    }
}

impl Default for MacCaptureBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl CaptureBackend for MacCaptureBackend {
    fn surfaces(&self) -> Result<Vec<CaptureSurfaceInfo>, CaptureError> {
        content::surfaces()
    }

    fn start(&mut self, request: &CaptureRequest, sink: FrameSink) -> Result<(), CaptureError> {
        if self.running.is_some() {
            return Err(CaptureError::State {
                message: "a screen capture is already running. Stop it before starting another."
                    .to_owned(),
            });
        }

        for warning in content::permission_warnings(request.include_webcam) {
            self.warn(warning);
        }

        let content = content::shareable_content()?;
        let resolved = content::resolve_surface(&content, request.surface_id.as_deref())?;
        let plan = CapturePlan::new(resolved.width, resolved.height, request.frame_rate)?;

        let frames = output::shared_sink(sink);
        let audio_slot: SharedAudioSlot = Arc::new(Mutex::new(None));
        let output = CaptureOutput::new(
            Arc::clone(&frames),
            Arc::clone(&audio_slot),
            self.clock.now(),
        );

        let audio_enabled = request.include_system_audio && content::system_audio_supported();
        if request.include_system_audio && !audio_enabled {
            self.warn(
                "System audio needs macOS 13 or newer. This take records the screen without it.",
            );
        }

        let configuration = stream::configuration(&plan, audio_enabled)?;
        let stream = stream::make_stream(&resolved.filter, &configuration, &output, audio_enabled)?;
        stream::start(&stream)?;

        let webcam = if request.include_webcam {
            spawn_webcam(
                Arc::clone(&frames),
                Arc::clone(&self.clock),
                Arc::clone(&self.warnings),
            )
        } else {
            None
        };

        self.running = Some(Running {
            stream: SendStream(stream),
            output,
            audio_enabled,
            webcam,
        });
        Ok(())
    }

    fn start_audio(&mut self, sink: AudioSink) -> Result<(), CaptureError> {
        let Some(running) = self.running.as_ref() else {
            return Err(CaptureError::State {
                message:
                    "system audio was requested before the screen started; start the take first."
                        .to_owned(),
            });
        };
        if !running.audio_enabled {
            return Err(CaptureError::Start {
                message: if content::system_audio_supported() {
                    "this take was started without system audio. Start a new take with desktop audio enabled."
                        .to_owned()
                } else {
                    "system audio needs macOS 13 or newer. Update macOS, or record the microphone instead."
                        .to_owned()
                },
            });
        }
        if running.output.has_audio() {
            return Ok(());
        }
        running.output.attach_audio(sink);
        Ok(())
    }

    fn stop(&mut self) -> Result<(), CaptureError> {
        let Some(running) = self.running.take() else {
            return Ok(());
        };
        let stop_result = stream::stop(&running.stream.0);
        if let Some(webcam) = running.webcam {
            webcam.stop();
        }
        drop(running.output);
        stop_result
    }
}

/// Starts the webcam reader, returning `None` (with a warning) when no camera can be opened.
fn spawn_webcam(
    frames: SharedFrameSink,
    clock: Arc<dyn Clock>,
    warnings: Arc<Mutex<Vec<String>>>,
) -> Option<WebcamHandle> {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = Arc::clone(&stop);
    let thread = std::thread::Builder::new()
        .name("ezdit-webcam".to_owned())
        .spawn(move || {
            let format =
                RequestedFormat::new::<RgbFormat>(RequestedFormatType::AbsoluteHighestFrameRate);
            let Ok(mut camera) = Camera::new(CameraIndex::Index(0), format) else {
                warn(&warnings, "No camera could be opened. The take records the screen only.");
                return;
            };
            if camera.open_stream().is_err() {
                warn(
                    &warnings,
                    "The camera refused to start. Allow Camera access in System Settings, then try again.",
                );
                return;
            }

            while !flag.load(Ordering::Relaxed) {
                let Ok(buffer) = camera.frame() else {
                    warn(&warnings, "The camera stopped delivering frames; the take continues without it.");
                    break;
                };
                let timestamp = clock.now();
                match buffer.decode_image::<RgbFormat>() {
                    Ok(image) => {
                        let (width, height) = image.dimensions();
                        let mut rgba = Vec::new();
                        if rgb_to_rgba(&image.into_raw(), &mut rgba).is_ok() {
                            let frame = CapturedFrame {
                                timestamp,
                                kind: AssetKind::Webcam,
                                width,
                                height,
                                rgba,
                            };
                            if let Ok(mut sink) = frames.lock() {
                                (sink)(frame);
                            }
                        }
                    }
                    Err(error) => {
                        warn(
                            &warnings,
                            format!("The camera frame could not be decoded ({error}); the take records the screen only."),
                        );
                        break;
                    }
                }
                std::thread::sleep(WEBCAM_INTERVAL);
            }
            let _ = camera.stop_stream();
        })
        .ok()?;

    Some(WebcamHandle {
        stop,
        thread: Some(thread),
    })
}

fn warn(warnings: &Arc<Mutex<Vec<String>>>, message: impl Into<String>) {
    let message = message.into();
    tracing::warn!(%message, "macOS capture warning");
    if let Ok(mut warnings) = warnings.lock() {
        warnings.push(message);
    }
}

/// Creates the backend the recorder shell should use.
#[must_use]
pub fn backend() -> Box<dyn CaptureBackend> {
    Box::new(MacCaptureBackend::new())
}
