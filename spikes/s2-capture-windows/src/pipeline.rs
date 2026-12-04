//! Recording orchestration: WGC frames + WASAPI audio + HUD -> fragmented MP4.
//!
//! The main thread pulls frames (the encoder is not `Send`), a worker thread
//! drains both WASAPI endpoints into a channel, and the HUD lives on its own
//! thread. Audio is mixed into one timeline when the run ends, which keeps the
//! encoder loop free of locks and lets the A/V drift be measured exactly.

use std::time::{Duration, Instant};

use crate::avsync::{AvSync, DRIFT_LIMIT_SECS};
use crate::config::Config;
use crate::encode::{EncodeStats, Recorder};
use crate::hud::Hud;
use crate::mixdown::{AudioBlock, Mixdown};
use crate::mp4probe;
use crate::wasapi::AudioCapture;
use crate::wgc::ScreenCapture;
use crate::{Result, SpikeError};

/// Result of one hardware validation run.
#[derive(Debug)]
pub struct RunReport {
    /// Encoder and packet statistics.
    pub encode: EncodeStats,
    /// Measured A/V drift and per-stream counts.
    pub sync: String,
    /// Whether drift is inside the 40 ms budget.
    pub sync_ok: bool,
    /// Whether the output is a fragmented MP4.
    pub fragmented: bool,
    /// Complete fragments found in the output.
    pub fragments: usize,
    /// Bytes of the output file.
    pub bytes: u64,
    /// Encoder frames per second over the capture window.
    pub capture_fps: f64,
}

impl RunReport {
    /// Whether the S2 acceptance criteria are met.
    pub fn passed(&self) -> bool {
        self.sync_ok && self.fragmented
    }
}

/// Record for `config.seconds` and report the numbers the card asks for.
pub fn record(config: &Config) -> Result<RunReport> {
    let _hud = if config.hud {
        match Hud::spawn("● REC — HUD excluded from capture") {
            Ok(hud) => Some(hud),
            Err(error) => {
                tracing::warn!("HUD unavailable: {error}");
                None
            }
        }
    } else {
        None
    };

    let mut screen = ScreenCapture::open(config.display)?;
    let audio = if config.audio {
        Some(AudioCapture::start(true, true)?)
    } else {
        None
    };
    let mut audio_blocks: Vec<AudioBlock> = Vec::new();
    let mut sync = AvSync::default();
    let mut recorder: Option<Recorder> = None;
    let mut video_origin: Option<f64> = None;
    let mut last_encoded = f64::NEG_INFINITY;
    let mut previous_pts = 0.0_f64;
    let mut captured_frames: u64 = 0;
    let min_gap = 0.75 / f64::from(config.fps.max(1));
    let budget = Duration::from_secs_f64(config.seconds);
    let started = Instant::now();

    while started.elapsed() < budget {
        if let Some(capture) = audio.as_ref() {
            audio_blocks.extend(capture.drain());
        }
        if let Some(frame) = screen.try_next_frame()? {
            let origin = *video_origin.get_or_insert(frame.pts_secs);
            let pts = frame.pts_secs - origin;
            if pts >= config.seconds {
                break;
            }
            if pts - last_encoded >= min_gap || recorder.is_none() {
                let recorder = match recorder.as_mut() {
                    Some(recorder) => recorder,
                    None => {
                        let opened = Recorder::create(
                            &config.output,
                            frame.width,
                            frame.height,
                            config.fps,
                            config.encoder.as_deref(),
                        )?;
                        recorder.insert(opened)
                    }
                };
                recorder.push_video(&frame, pts)?;
                let duration = if captured_frames == 0 {
                    1.0 / f64::from(config.fps.max(1))
                } else {
                    (pts - previous_pts).max(1e-6)
                };
                sync.record_video(pts, duration);
                previous_pts = pts;
                last_encoded = pts;
                captured_frames += 1;
            } else if let Some(recorder) = recorder.as_mut() {
                recorder.note_skipped_frame();
            }
        }
        std::thread::sleep(Duration::from_millis(1));
    }
    let capture_window = started.elapsed().as_secs_f64();

    if let Some(audio) = audio {
        audio_blocks.extend(audio.stop());
    }

    let Some(recorder) = recorder else {
        return Err(SpikeError::Unavailable(
            "No frames were captured; check that the display exists and is not protected."
                .to_owned(),
        ));
    };

    // Place audio on the same zero as the encoded video (its first frame), so
    // audio captured before that instant is trimmed instead of shifting the
    // whole audio track later relative to the video.
    let mix_origin = match video_origin {
        Some(video) => video,
        None => {
            return Err(SpikeError::Unavailable(
                "No capture clock was recorded.".to_owned(),
            ));
        }
    };
    for block in &audio_blocks {
        sync.record_audio(block.pts_secs, block.duration_secs());
    }

    let sample_rate = audio_blocks
        .first()
        .map(|block| block.rate)
        .unwrap_or(crate::encode::AUDIO_RATE);
    let mut mixdown = Mixdown::new(sample_rate, config.seconds + 1.0);
    for block in &audio_blocks {
        mixdown.add(block, mix_origin);
    }
    let (early, late) = mixdown.boundary_clamps();
    if early > 0 || late > 0 {
        tracing::warn!("Audio blocks clamped at the timeline edge: {early} early, {late} late");
    }

    let mixed = mixdown.samples();
    let mut recorder = recorder;
    recorder.push_audio(&mixed)?;
    let encode = recorder.finish()?;

    let output_path = config.output.clone();
    let bytes = std::fs::metadata(&output_path)
        .map(|metadata| metadata.len())
        .map_err(|error| SpikeError::io("read", output_path.display().to_string(), error))?;
    let data = std::fs::read(&output_path)
        .map_err(|error| SpikeError::io("read", output_path.display().to_string(), error))?;
    let scan = mp4probe::scan(&data);
    let report = RunReport {
        encode,
        sync: sync.report().to_string(),
        sync_ok: sync.report().within_limit().unwrap_or(false),
        fragmented: scan.is_fragmented(),
        fragments: scan.fragment_count(),
        bytes,
        capture_fps: encode.video_frames as f64 / capture_window.max(1e-6),
    };

    print_report(config, &report);
    if !report.passed() {
        tracing::warn!(
            "S2 acceptance NOT met: drift limit is {} ms and the file must be fragmented.",
            DRIFT_LIMIT_SECS * 1000.0
        );
    }
    Ok(report)
}

fn print_report(config: &Config, report: &RunReport) {
    println!("── spike S2-W (Windows capture) ──────────────────────────────");
    println!(
        "file      {} ({} bytes, {} fragments, fragmented={})",
        config.output_display(),
        report.bytes,
        report.fragments,
        report.fragmented
    );
    println!(
        "video     {} frames, {:.1} fps captured, encoder {}, {} packets",
        report.encode.video_frames,
        report.capture_fps,
        report.encode.encoder,
        report.encode.packets
    );
    println!(
        "skipped   {} frames (pacing to {} fps)",
        report.encode.skipped_frames, config.fps
    );
    println!("encoder   {:.2} s wall time", report.encode.encode_secs);
    println!("{}", report.sync);
    println!(
        "verdict   {}",
        if report.passed() {
            "PASS — drift <= 40 ms and the MP4 is fragmented"
        } else {
            "FAIL — see the av-sync line and the fragmented flag above"
        }
    );
}
