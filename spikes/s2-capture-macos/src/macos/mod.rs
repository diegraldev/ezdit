//! macOS-only ScreenCaptureKit capture path.
//!
//! Every FFI call here is gated by `target_os = "macos"` at the module level;
//! on Linux this file is not compiled, so `cargo test` stays green while
//! `cargo check --target aarch64-apple-darwin` type-checks it.

#![allow(unsafe_code)]

mod capture;
mod output;
mod writer;

use std::time::{Duration, Instant};

use thiserror::Error;

use crate::cli::CaptureOptions;
use crate::fragment::{FragmentReport, scan};
use crate::metrics::SyncSummary;
use crate::plan::{CapturePlan, PlanError};

/// Everything the spike reports after a run.
pub struct CaptureOutcome {
    /// A/V drift statistics for video versus system audio.
    pub sync: SyncSummary,
    /// Fragmentation state of the written file.
    pub fragments: FragmentReport,
    /// Samples dropped because the encoder was not ready.
    pub dropped: u64,
    /// Microphone buffers seen.
    pub mic_buffers: u64,
}

/// A user-facing failure from the macOS capture path.
#[derive(Debug, Error)]
pub enum SpikeError {
    /// A weak-linked framework constant was unavailable.
    #[error(
        "this Mac does not provide `{0}`; the spike needs macOS 13 or newer (microphone capture needs macOS 15)"
    )]
    MissingFrameworkSymbol(&'static str),
    /// Screen Recording permission is missing or screen content could not be read.
    #[error(
        "could not read screen content: {0}. Grant Screen Recording to your terminal in System Settings > Privacy & Security > Screen & System Audio Recording, then restart it"
    )]
    ShareableContent(String),
    /// The requested display does not exist.
    #[error("no display with id {requested} exists; available display ids: {available}")]
    DisplayNotFound {
        /// Id as requested.
        requested: u32,
        /// Ids that do exist.
        available: String,
    },
    /// AVAssetWriter failed.
    #[error("the MP4 writer failed: {0}")]
    AssetWriter(String),
    /// ScreenCaptureKit refused to start.
    #[error("ScreenCaptureKit could not start capturing: {0}")]
    StartStream(String),
    /// ScreenCaptureKit failed while stopping.
    #[error("ScreenCaptureKit could not stop capturing: {0}")]
    StopStream(String),
    /// The encoding path failed mid-run.
    #[error("capture failed while running: {0}")]
    Capture(String),
    /// Reading/writing a file failed.
    #[error("could not access `{path}`: {source}")]
    Io {
        /// Path involved.
        path: String,
        /// Underlying error.
        source: std::io::Error,
    },
    /// The display/frame-rate combination is not capturable.
    #[error("{0}")]
    Plan(#[from] PlanError),
}

/// Run a capture; `None` means `--list` printed and exited.
pub fn run(options: &CaptureOptions) -> Result<Option<CaptureOutcome>, SpikeError> {
    let content = capture::shareable_content()?;

    if options.list {
        print!("{}", capture::describe(&content));
        return Ok(None);
    }

    let display = capture::pick_display(&content, options.display)?;
    let width = u32::try_from(unsafe { display.width() }).unwrap_or(0);
    let height = u32::try_from(unsafe { display.height() }).unwrap_or(0);
    let plan = CapturePlan::new(width, height, options.fps)?;

    let mic = options.mic && capture::mic_supported();
    if options.mic && !mic {
        eprintln!("warning: microphone capture needs macOS 15 or newer; continuing without it");
    }

    let excluded = capture::own_windows(&content);
    let filter = capture::content_filter(&display, &excluded);
    let configuration = capture::stream_configuration(&plan, mic)?;

    println!(
        "capturing display {width}x{height} as {}x{} @ {} fps, ~{:.1} Mbps, {} s, system audio{}, mic{}",
        plan.width,
        plan.height,
        plan.fps,
        plan.video_mbps(),
        options.duration,
        if mic { " + mic" } else { "" },
        if mic { "" } else { " off" },
    );
    println!("own windows excluded: {}", excluded.count());

    let writer = writer::FragmentedWriter::new(&options.out, &plan, mic)?;
    let output = output::CaptureOutput::new(writer);
    let stream = capture::make_stream(&filter, &configuration, &output, mic)?;

    capture::start(&stream)?;
    let started = Instant::now();
    let duration = Duration::from_secs_f64(options.duration);
    while started.elapsed() < duration {
        std::thread::sleep(Duration::from_millis(500).min(duration));
        let sync = output.metrics();
        let (stats, error) = output.stats();
        println!(
            "  {:5.1} s  video {:5} frames  audio {:6} buffers  drift {:+.1} ms{}",
            started.elapsed().as_secs_f64(),
            sync.video_frames,
            sync.audio_buffers,
            sync.drift_ms,
            error
                .as_deref()
                .map(|message| format!("  error: {message}"))
                .unwrap_or_default(),
        );
        if error.is_some() {
            break;
        }
        if stats.dropped > 0 && sync.video_frames % 300 == 0 {
            println!("  dropped {} samples so far", stats.dropped);
        }
    }

    capture::stop(&stream)?;
    let (stats, deferred) = output.stats();
    output.finish()?;
    if let Some(message) = deferred {
        return Err(SpikeError::Capture(message));
    }

    let bytes = std::fs::read(&options.out).map_err(|source| SpikeError::Io {
        path: options.out.display().to_string(),
        source,
    })?;

    Ok(Some(CaptureOutcome {
        sync: output.metrics(),
        fragments: scan(&bytes),
        dropped: stats.dropped,
        mic_buffers: stats.mic_buffers,
    }))
}
