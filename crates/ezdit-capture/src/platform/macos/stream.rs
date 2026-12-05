//! `SCStream` configuration and lifecycle with real error reporting.
//!
//! ScreenCaptureKit starts and stops asynchronously. A take that "started" without waiting for the
//! completion handler writes a zero-frame file, so every transition here blocks until the system
//! answers or the timeout expires.

use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::AllocAnyThread;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_core_media::CMTime;
use objc2_foundation::NSError;
use objc2_screen_capture_kit::{
    SCContentFilter, SCStream, SCStreamConfiguration, SCStreamOutput, SCStreamOutputType,
};

use crate::CaptureError;
use crate::platform::macos::output::CaptureOutput;
use crate::platform::macos::pixel::PIXEL_FORMAT_32BGRA;
use crate::platform::macos::plan::CapturePlan;

/// How long we wait for ScreenCaptureKit's asynchronous hand-shakes.
const RPC_TIMEOUT: Duration = Duration::from_secs(15);

/// Builds the stream configuration for a plan.
///
/// The cursor is always hidden: the editor renders its own styled cursor from telemetry, and a
/// system cursor baked into the pixels would double it.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the frame rate cannot be expressed as a `CMTime`.
pub(crate) fn configuration(
    plan: &CapturePlan,
    audio: bool,
) -> Result<Retained<SCStreamConfiguration>, CaptureError> {
    let fps = i32::try_from(plan.fps).map_err(|_| CaptureError::Start {
        message: "the requested frame rate does not fit ScreenCaptureKit's timescale; choose 30 or 60 fps.".to_owned(),
    })?;

    // SAFETY: `new` is the documented allocator for a fresh configuration; every setter below takes
    // scalars or values derived from the validated plan.
    let configuration = unsafe { SCStreamConfiguration::new() };
    unsafe {
        configuration.setWidth(usize::try_from(plan.width).unwrap_or(1920));
        configuration.setHeight(usize::try_from(plan.height).unwrap_or(1080));
        configuration.setPixelFormat(PIXEL_FORMAT_32BGRA);
        configuration.setMinimumFrameInterval(CMTime::new(1, fps));
        configuration.setShowsCursor(false);
        configuration.setQueueDepth(6);
        configuration.setScalesToFit(true);
        configuration.setCapturesAudio(audio);
        configuration.setExcludesCurrentProcessAudio(true);
        configuration.setSampleRate(isize::try_from(plan.audio_sample_rate).unwrap_or(48_000));
        configuration.setChannelCount(isize::try_from(plan.audio_channels).unwrap_or(2));
    }
    Ok(configuration)
}

/// Creates a stream, attaches the frame output and (when `audio`) the system-audio output.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when ScreenCaptureKit rejects an output.
pub(crate) fn make_stream(
    filter: &SCContentFilter,
    configuration: &SCStreamConfiguration,
    output: &CaptureOutput,
    audio: bool,
) -> Result<Retained<SCStream>, CaptureError> {
    // SAFETY: the filter and configuration are live for the duration of the take; `None` lets
    // ScreenCaptureKit use its own serial sample-handler queue.
    let stream = unsafe {
        SCStream::initWithFilter_configuration_delegate(
            SCStream::alloc(),
            filter,
            configuration,
            None,
        )
    };
    add_output(&stream, output, SCStreamOutputType::Screen)?;
    if audio {
        add_output(&stream, output, SCStreamOutputType::Audio)?;
    }
    Ok(stream)
}

fn add_output(
    stream: &SCStream,
    output: &CaptureOutput,
    kind: SCStreamOutputType,
) -> Result<(), CaptureError> {
    let protocol: &ProtocolObject<dyn SCStreamOutput> = ProtocolObject::from_ref(output);
    // SAFETY: the output outlives the stream (the backend holds both) and `None` selects the
    // system queue, so frames never run on the caller's thread.
    unsafe { stream.addStreamOutput_type_sampleHandlerQueue_error(protocol, kind, None) }.map_err(
        |error| CaptureError::Start {
            message: format!(
                "this screen could not be captured ({}). Pick another screen or window.",
                error.localizedDescription()
            ),
        },
    )
}

/// Starts capture and waits for ScreenCaptureKit to acknowledge it.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the system refuses or times out.
pub(crate) fn start(stream: &SCStream) -> Result<(), CaptureError> {
    let (sender, receiver) = mpsc::channel();
    let block = RcBlock::new(move |error: *mut NSError| {
        let message = if error.is_null() {
            None
        } else {
            // SAFETY: ScreenCaptureKit hands us a valid NSError.
            Some(unsafe { (*error).localizedDescription() }.to_string())
        };
        let _ = sender.send(message);
    });
    // SAFETY: the block lives until the completion handler runs or the timeout drops it.
    unsafe { stream.startCaptureWithCompletionHandler(Some(&block)) };
    match receiver.recv_timeout(RPC_TIMEOUT) {
        Ok(None) => Ok(()),
        Ok(Some(message)) => Err(CaptureError::Start {
            message: format!(
                "ScreenCaptureKit could not start capturing ({message}). Pick another screen and try again."
            ),
        }),
        Err(_) => Err(CaptureError::Start {
            message: "ScreenCaptureKit did not answer within 15 seconds. Close other screen recorders and try again.".to_owned(),
        }),
    }
}

/// Stops capture and waits until in-flight sample callbacks have drained.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the system refuses or times out; the caller still drops the
/// stream afterwards so the file is closed either way.
pub(crate) fn stop(stream: &SCStream) -> Result<(), CaptureError> {
    let (sender, receiver) = mpsc::channel();
    let block = RcBlock::new(move |error: *mut NSError| {
        let message = if error.is_null() {
            None
        } else {
            // SAFETY: ScreenCaptureKit hands us a valid NSError.
            Some(unsafe { (*error).localizedDescription() }.to_string())
        };
        let _ = sender.send(message);
    });
    // SAFETY: the block lives until the completion handler runs or the timeout drops it.
    unsafe { stream.stopCaptureWithCompletionHandler(Some(&block)) };
    match receiver.recv_timeout(RPC_TIMEOUT) {
        Ok(None) => Ok(()),
        Ok(Some(message)) => Err(CaptureError::Start {
            message: format!("ScreenCaptureKit could not stop capturing cleanly ({message})."),
        }),
        Err(_) => Err(CaptureError::Start {
            message: "ScreenCaptureKit did not stop within 15 seconds; some frames may be missing."
                .to_owned(),
        }),
    }
}
