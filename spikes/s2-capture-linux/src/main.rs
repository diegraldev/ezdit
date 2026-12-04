//! T0.4 / S2-L Linux capture spike.
//!
//! Evaluates the Linux recording path that ezdit will ship:
//! xdg-desktop-portal ScreenCast → PipeWire (cursor metadata) → fragmented MP4,
//! with system audio + mic, evdev clicks, plus `scap` and `nokhwa` checks.
//!
//! This is throwaway code: no error taxonomy, no public API, no tests. The
//! findings note lives in the PR body; metrics are written next to the output.

mod evdev_monitor;
mod portal_capture;
mod probe;
mod uinput_poke;
mod webcam_probe;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone)]
pub struct RecordOptions {
    pub seconds: u64,
    pub out: Option<std::path::PathBuf>,
    pub encoder: String,
    pub audio: bool,
    pub kill_at: Option<u64>,
    pub write: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CursorSample {
    /// Milliseconds since the first captured frame.
    pub t_ms: u64,
    /// Absolute compositor position (`stream.position + cursor.position`).
    pub x: f64,
    pub y: f64,
    pub visible: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Click {
    pub t_ms: u64,
    pub button: String,
    pub device: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct CaptureStats {
    pub width: u32,
    pub height: u32,
    pub format: String,
    pub frames: u64,
    pub duplicate_frames: u64,
    pub elapsed_ms: u64,
    pub first_pts_ms: f64,
    pub last_pts_ms: f64,
    pub cursor_samples: Vec<CursorSample>,
    pub clicks: Vec<Click>,
    pub encoder: String,
    pub audio: bool,
    pub output: Option<String>,
}

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()),
        )
        .without_time()
        .init();

    let args: Vec<String> = std::env::args().collect();
    let command = args.get(1).map(String::as_str).unwrap_or("help");

    match command {
        "probe" => probe::run(),
        "record" => {
            let seconds = value(&args, "--seconds")
                .and_then(|v| v.parse().ok())
                .unwrap_or(30);
            let out = value(&args, "--out").map(std::path::PathBuf::from);
            let encoder = value(&args, "--encoder").unwrap_or_else(|| "h264_nvenc".to_string());
            let options = RecordOptions {
                seconds,
                out,
                encoder,
                audio: !flag(&args, "--no-audio"),
                kill_at: value(&args, "--kill-at").and_then(|v| v.parse().ok()),
                write: !flag(&args, "--no-write"),
            };
            tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()?
                .block_on(portal_capture::record(options))
        }
        "webcam" => {
            let seconds = value(&args, "--seconds")
                .and_then(|v| v.parse().ok())
                .unwrap_or(3);
            let device = value(&args, "--device")
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
            webcam_probe::run(device, seconds)
        }
        "evdev" => {
            let seconds = value(&args, "--seconds")
                .and_then(|v| v.parse().ok())
                .unwrap_or(10);
            let clicks = evdev_monitor::monitor(seconds, None)?;
            println!("{}", serde_json::to_string_pretty(&clicks)?);
            Ok(())
        }
        "poke" => {
            let x = value(&args, "--x")
                .and_then(|v| v.parse().ok())
                .unwrap_or(960);
            let y = value(&args, "--y")
                .and_then(|v| v.parse().ok())
                .unwrap_or(540);
            uinput_poke::click(x, y)
        }
        "wiggle" => {
            let seconds = value(&args, "--seconds")
                .and_then(|v| v.parse().ok())
                .unwrap_or(30);
            uinput_poke::wiggle(seconds)
        }
        "ffprobe" => {
            let path = args
                .get(2)
                .context("usage: spike-s2-capture-linux ffprobe <file.mp4>")?;
            probe::ffprobe(path)
        }
        _ => {
            println!(
                "T0.4 / S2-L Linux capture spike\n\n\
                 commands:\n  \
                 probe                                  environment + portal/scap/nokhwa/evdev check\n  \
                 record [--seconds N] [--out f.mp4]     portal+PipeWire capture, cursors, clicks, fMP4\n         \
                 [--encoder h264_nvenc] [--no-audio] [--kill-at S] [--no-write]\n  \
                 webcam [--device 0] [--seconds N]      nokhwa capture check\n  \
                 evdev  [--seconds N]                   evdev click monitor\n  \
                 wiggle [--seconds N]                   move the pointer (uinput, portal picker helper)\n  \
                 poke   [--x PX] [--y PY]               click once (uinput, portal picker helper)\n  \
                 ffprobe <file.mp4>                     stream durations + A/V drift\n\n\
                 scap is evaluated by the isolated sibling crate: cd scap-probe && cargo run --release"
            );
            Ok(())
        }
    }
}

fn value(args: &[String], key: &str) -> Option<String> {
    args.iter()
        .position(|a| a == key)
        .and_then(|i| args.get(i + 1))
        .cloned()
}

fn flag(args: &[String], key: &str) -> bool {
    args.iter().any(|a| a == key)
}
