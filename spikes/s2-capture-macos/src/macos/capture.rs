//! ScreenCaptureKit setup: shareable content, content filter that excludes our
//! own windows, stream configuration, and start/stop with real error reporting.

use std::sync::mpsc;
use std::time::Duration;

use block2::RcBlock;
use objc2::AllocAnyThread;
use objc2::rc::Retained;
use objc2::runtime::ProtocolObject;
use objc2_core_media::CMTime;
use objc2_foundation::{NSArray, NSError, NSProcessInfo};
use objc2_screen_capture_kit::{
    SCContentFilter, SCDisplay, SCRunningApplication, SCShareableContent, SCStream,
    SCStreamConfiguration, SCStreamOutput, SCStreamOutputType, SCWindow,
};

use crate::macos::SpikeError;
use crate::macos::output::CaptureOutput;
use crate::macos::writer::PIXEL_FORMAT_420V;
use crate::plan::CapturePlan;

/// How long we wait for ScreenCaptureKit's asynchronous hand-shakes.
const RPC_TIMEOUT: Duration = Duration::from_secs(15);

/// Fetch the capturable displays/windows/applications.
pub fn shareable_content() -> Result<Retained<SCShareableContent>, SpikeError> {
    let (sender, receiver) = mpsc::channel();
    let block = RcBlock::new(
        move |content: *mut SCShareableContent, error: *mut NSError| {
            let result = if !error.is_null() {
                // SAFETY: ScreenCaptureKit hands us a valid NSError for the call.
                Err(unsafe { (*error).localizedDescription().to_string() })
            } else if content.is_null() {
                Err("ScreenCaptureKit returned no content".to_owned())
            } else {
                // SAFETY: non-null, and the completion handler owns a reference.
                unsafe { Retained::retain(content) }
                    .ok_or_else(|| "could not retain SCShareableContent".to_owned())
            };
            let _ = sender.send(result);
        },
    );
    unsafe { SCShareableContent::getShareableContentWithCompletionHandler(&block) };
    receiver
        .recv_timeout(RPC_TIMEOUT)
        .map_err(|_| {
            SpikeError::ShareableContent(
                "timed out waiting for screen-capture permission".to_owned(),
            )
        })?
        .map_err(SpikeError::ShareableContent)
}

/// Pick the requested display id, or the first display.
pub fn pick_display(
    content: &SCShareableContent,
    requested: Option<u32>,
) -> Result<Retained<SCDisplay>, SpikeError> {
    let displays = unsafe { content.displays() };
    let available: Vec<u32> = displays
        .iter()
        .map(|display| unsafe { display.displayID() })
        .collect();

    if let Some(requested) = requested {
        if let Some(display) = displays
            .iter()
            .find(|display| unsafe { display.displayID() } == requested)
        {
            return Ok(display);
        }
        return Err(SpikeError::DisplayNotFound {
            requested,
            available: available
                .iter()
                .map(u32::to_string)
                .collect::<Vec<_>>()
                .join(", "),
        });
    }

    displays.iter().next().ok_or_else(|| {
        SpikeError::ShareableContent("no displays are available to capture".to_owned())
    })
}

/// Windows owned by this process. Capturing them would show the recorder's own
/// UI (the ezdit HUD) back to the user.
pub fn own_windows(content: &SCShareableContent) -> Retained<NSArray<SCWindow>> {
    let pid = i32::try_from(std::process::id()).unwrap_or(-1);
    let mut excluded: Vec<Retained<SCWindow>> = Vec::new();
    for window in unsafe { content.windows() }.iter() {
        let Some(owner) = (unsafe { window.owningApplication() }) else {
            continue;
        };
        if owner_pid(&owner) == pid {
            excluded.push(window);
        }
    }
    NSArray::from_retained_slice(&excluded)
}

fn owner_pid(application: &SCRunningApplication) -> i32 {
    unsafe { application.processID() }
}

/// Display filter that excludes our own windows.
pub fn content_filter(
    display: &SCDisplay,
    excluded: &NSArray<SCWindow>,
) -> Retained<SCContentFilter> {
    // SAFETY: both arguments are live ScreenCaptureKit objects.
    unsafe {
        SCContentFilter::initWithDisplay_excludingWindows(
            SCContentFilter::alloc(),
            display,
            excluded,
        )
    }
}

/// Stream configuration for a 60 fps capture at the display's native size.
pub fn stream_configuration(
    plan: &CapturePlan,
    mic: bool,
) -> Result<Retained<SCStreamConfiguration>, SpikeError> {
    // SAFETY: `new` is the documented allocator for a fresh configuration.
    let configuration = unsafe { SCStreamConfiguration::new() };
    let fps = i32::try_from(plan.fps).map_err(|_| {
        SpikeError::StartStream(
            "frame rate does not fit ScreenCaptureKit's CMTime timescale".to_owned(),
        )
    })?;

    // SAFETY: freshly allocated configuration; all setters take scalars or
    // valid CMTime values.
    unsafe {
        configuration.setWidth(usize::try_from(plan.width).unwrap_or(1920));
        configuration.setHeight(usize::try_from(plan.height).unwrap_or(1080));
        configuration.setPixelFormat(PIXEL_FORMAT_420V);
        configuration.setMinimumFrameInterval(CMTime::new(1, fps));
        configuration.setShowsCursor(true);
        configuration.setQueueDepth(6);
        configuration.setCapturesAudio(true);
        configuration.setExcludesCurrentProcessAudio(true);
        configuration.setSampleRate(plan.audio_sample_rate as isize);
        configuration.setChannelCount(plan.audio_channels as isize);
        if mic {
            configuration.setCaptureMicrophone(true);
        }
    }
    Ok(configuration)
}

/// macOS version gate for the microphone path (SCK mic landed in macOS 15).
pub fn mic_supported() -> bool {
    let version = NSProcessInfo::processInfo().operatingSystemVersion();
    version.majorVersion >= 15
}

/// Create the stream and attach video, system-audio and (optionally) mic outputs.
pub fn make_stream(
    filter: &SCContentFilter,
    configuration: &SCStreamConfiguration,
    output: &CaptureOutput,
    mic: bool,
) -> Result<Retained<SCStream>, SpikeError> {
    // SAFETY: filter/configuration are live, the delegate is optional.
    let stream = unsafe {
        SCStream::initWithFilter_configuration_delegate(
            SCStream::alloc(),
            filter,
            configuration,
            None,
        )
    };

    add_output(&stream, output, SCStreamOutputType::Screen)?;
    add_output(&stream, output, SCStreamOutputType::Audio)?;
    if mic {
        add_output(&stream, output, SCStreamOutputType::Microphone)?;
    }
    Ok(stream)
}

fn add_output(
    stream: &SCStream,
    output: &CaptureOutput,
    kind: SCStreamOutputType,
) -> Result<(), SpikeError> {
    let protocol: &ProtocolObject<dyn SCStreamOutput> = ProtocolObject::from_ref(output);
    // SAFETY: the output object outlives the stream in `run`, and `None` lets
    // ScreenCaptureKit use its own serial sample-handler queue.
    unsafe { stream.addStreamOutput_type_sampleHandlerQueue_error(protocol, kind, None) }
        .map_err(|error| SpikeError::StartStream(error.localizedDescription().to_string()))
}

/// Start capture and wait for ScreenCaptureKit to acknowledge it.
pub fn start(stream: &SCStream) -> Result<(), SpikeError> {
    let (sender, receiver) = mpsc::channel();
    let block = RcBlock::new(move |error: *mut NSError| {
        let message = if error.is_null() {
            None
        } else {
            // SAFETY: ScreenCaptureKit hands us a valid NSError.
            Some(unsafe { (*error).localizedDescription().to_string() })
        };
        let _ = sender.send(message);
    });
    unsafe { stream.startCaptureWithCompletionHandler(Some(&block)) };
    match receiver.recv_timeout(RPC_TIMEOUT) {
        Ok(None) => Ok(()),
        Ok(Some(message)) => Err(SpikeError::StartStream(message)),
        Err(_) => Err(SpikeError::StartStream(
            "timed out waiting for ScreenCaptureKit to start".to_owned(),
        )),
    }
}

/// Stop capture and wait until in-flight sample callbacks have drained.
pub fn stop(stream: &SCStream) -> Result<(), SpikeError> {
    let (sender, receiver) = mpsc::channel();
    let block = RcBlock::new(move |error: *mut NSError| {
        let message = if error.is_null() {
            None
        } else {
            // SAFETY: ScreenCaptureKit hands us a valid NSError.
            Some(unsafe { (*error).localizedDescription().to_string() })
        };
        let _ = sender.send(message);
    });
    unsafe { stream.stopCaptureWithCompletionHandler(Some(&block)) };
    match receiver.recv_timeout(RPC_TIMEOUT) {
        Ok(None) => Ok(()),
        Ok(Some(message)) => Err(SpikeError::StopStream(message)),
        Err(_) => Err(SpikeError::StopStream(
            "timed out waiting for ScreenCaptureKit to stop".to_owned(),
        )),
    }
}

/// Human-readable listing for `--list`.
pub fn describe(content: &SCShareableContent) -> String {
    let mut out = String::from("Displays\n");
    for display in unsafe { content.displays() }.iter() {
        let id = unsafe { display.displayID() };
        let width = unsafe { display.width() };
        let height = unsafe { display.height() };
        out.push_str(&format!("  [{id}] {width}x{height}\n"));
    }

    out.push_str("Windows\n");
    let windows = unsafe { content.windows() };
    for window in windows.iter() {
        let id = unsafe { window.windowID() };
        let title = unsafe { window.title() }
            .map(|title| title.to_string())
            .unwrap_or_default();
        let owner = unsafe { window.owningApplication() }
            .map(|application| unsafe { application.applicationName() }.to_string())
            .unwrap_or_default();
        out.push_str(&format!("  [{id}] {owner}: {title}\n"));
    }
    out
}
