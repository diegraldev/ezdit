//! `probe` and `ffprobe` helpers: environment, portal cursor modes, cameras,
//! evdev devices, available encoders, and stream durations/drift.

use std::process::Command;

use anyhow::{Context, Result};
use ashpd::desktop::screencast::Screencast;
use serde::{Deserialize, Serialize};

pub fn run() -> Result<()> {
    println!("session: {:?}", std::env::var("XDG_SESSION_TYPE"));
    println!("desktop: {:?}", std::env::var("XDG_CURRENT_DESKTOP"));
    println!("wayland: {:?}", std::env::var("WAYLAND_DISPLAY"));
    println!("display: {:?}", std::env::var("DISPLAY"));
    println!(
        "input group membership: {}",
        std::fs::read_to_string("/proc/self/status")
            .ok()
            .and_then(|status| status
                .lines()
                .find(|l| l.starts_with("Groups:"))
                .map(str::to_string))
            .unwrap_or_default()
    );

    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    runtime.block_on(async {
        match Screencast::new().await {
            Ok(portal) => match portal.available_cursor_modes().await {
                Ok(modes) => println!(
                    "portal ScreenCast: available cursor modes 0b{:03b} (hidden={} embedded={} metadata={})",
                    modes.bits(),
                    modes.contains(ashpd::desktop::screencast::CursorMode::HIDDEN),
                    modes.contains(ashpd::desktop::screencast::CursorMode::EMBEDDED),
                    modes.contains(ashpd::desktop::screencast::CursorMode::METADATA),
                ),
                Err(err) => println!("portal ScreenCast: cursor-mode query failed: {err}"),
            },
            Err(err) => println!("portal ScreenCast unavailable: {err}"),
        }
    });

    match nokhwa::query(nokhwa::utils::ApiBackend::Auto) {
        Ok(cameras) => {
            println!("nokhwa cameras: {}", cameras.len());
            for camera in cameras {
                println!("  {camera:?}");
            }
        }
        Err(err) => println!("nokhwa query failed: {err}"),
    }

    let devices: Vec<_> = evdev::enumerate()
        .filter(|(_, device)| device.supported_events().contains(evdev::EventType::KEY))
        .map(|(path, device)| {
            format!(
                "{} ({})",
                device.name().unwrap_or("unnamed"),
                path.display()
            )
        })
        .collect();
    println!("evdev input devices: {devices:#?}");

    let encoders = Command::new("ffmpeg")
        .args(["-hide_banner", "-encoders"])
        .output()
        .context("running `ffmpeg -encoders` (is FFmpeg installed?)")?;
    let encoders = String::from_utf8_lossy(&encoders.stdout);
    for encoder in ["h264_nvenc", "h264_vaapi", "libopenh264", "libx264"] {
        println!(
            "ffmpeg encoder {encoder}: {}",
            encoders
                .lines()
                .any(|line| line.split_whitespace().nth(1) == Some(encoder))
        );
    }

    let sink = Command::new("pactl").arg("get-default-sink").output();
    let source = Command::new("pactl").arg("get-default-source").output();
    if let (Ok(sink), Ok(source)) = (sink, source) {
        println!(
            "audio: default sink={:?} monitor={:?} source={:?}",
            String::from_utf8_lossy(&sink.stdout).trim(),
            format!("{}.monitor", String::from_utf8_lossy(&sink.stdout).trim()),
            String::from_utf8_lossy(&source.stdout).trim()
        );
    }
    Ok(())
}

#[derive(Debug, Deserialize, Serialize)]
struct ProbeStream {
    index: u32,
    codec_type: Option<String>,
    codec_name: Option<String>,
    duration: Option<String>,
    start_time: Option<String>,
    nb_frames: Option<String>,
}

#[derive(Debug, Deserialize, Serialize)]
struct ProbeOutput {
    streams: Vec<ProbeStream>,
}

pub fn ffprobe(path: &str) -> Result<()> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=index,codec_type,codec_name,duration,start_time,nb_frames",
            "-of",
            "json",
            path,
        ])
        .output()
        .context("running ffprobe")?;
    if !output.status.success() {
        anyhow::bail!(
            "ffprobe failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    let probe: ProbeOutput = serde_json::from_slice(&output.stdout)?;
    let mut video = None;
    let mut audio = None;
    for stream in &probe.streams {
        let duration = stream
            .duration
            .as_deref()
            .and_then(|d| d.parse::<f64>().ok());
        println!(
            "stream {}: {:?}/{:?} duration={:?} start={:?} frames={:?}",
            stream.index,
            stream.codec_type,
            stream.codec_name,
            stream.duration,
            stream.start_time,
            stream.nb_frames
        );
        match stream.codec_type.as_deref() {
            Some("video") => video = duration,
            Some("audio") => audio = duration,
            _ => {}
        }
    }
    if let (Some(video), Some(audio)) = (video, audio) {
        println!(
            "A/V drift: {:+.1} ms (video {video:.3}s, audio {audio:.3}s)",
            (video - audio) * 1000.0
        );
    }
    Ok(())
}
