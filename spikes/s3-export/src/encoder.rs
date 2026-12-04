//! FFmpeg encode sink: raw NV12 frames on stdin -> H.264 MP4 on disk.
//!
//! The spike deliberately talks to the `ffmpeg` CLI. It keeps the experiment to
//! one process boundary and lets us try every hardware encoder the local FFmpeg
//! build ships without writing `ffmpeg-sys` glue first.

use std::io::Write;
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{Receiver, SyncSender, sync_channel};
use std::thread::JoinHandle;

use anyhow::{Context, Result, bail};

/// One FFmpeg encoder candidate, with the arguments that make it produce H.264.
pub struct EncoderSpec {
    /// Encoder name as reported by `ffmpeg -encoders` (e.g. `h264_nvenc`).
    pub name: String,
    /// Output-side arguments (`-c:v ... -b:v ...`).
    pub args: Vec<String>,
    /// Input-side arguments that must precede `-i` (e.g. `-vaapi_device`).
    pub pre_input: Vec<String>,
    /// True for hardware encoders.
    pub hardware: bool,
}

/// Picks an encoder from the FFmpeg build and verifies it really initialises.
pub fn pick_encoder(requested: &str) -> Result<EncoderSpec> {
    let available = ffmpeg_encoders()?;
    if requested != "auto" {
        let spec = spec_for(requested, &available)
            .with_context(|| format!("encoder `{requested}` is not in this FFmpeg build"))?;
        probe(&spec)?;
        return Ok(spec);
    }

    let candidates: &[&str] = if cfg!(target_os = "macos") {
        &["h264_videotoolbox", "libopenh264"]
    } else if cfg!(target_os = "windows") {
        &["h264_nvenc", "h264_qsv", "h264_amf", "libopenh264"]
    } else {
        &["h264_nvenc", "h264_vaapi", "h264_vulkan", "libopenh264"]
    };

    let mut failures = Vec::new();
    for name in candidates {
        let Some(spec) = spec_for(name, &available) else {
            continue;
        };
        match probe(&spec) {
            Ok(()) => return Ok(spec),
            Err(error) => failures.push(format!("{name}: {error:#}")),
        }
    }
    bail!(
        "no working H.264 encoder found; tried {}",
        failures.join("; ")
    );
}

fn spec_for(name: &str, available: &str) -> Option<EncoderSpec> {
    if !available
        .lines()
        .any(|line| line.split_whitespace().any(|field| field == name))
    {
        return None;
    }
    let hardware = name != "libopenh264";
    let (pre_input, args): (Vec<&str>, Vec<&str>) = match name {
        "h264_nvenc" => (
            vec![],
            vec![
                "-c:v",
                "h264_nvenc",
                "-preset",
                "p4",
                "-tune",
                "ll",
                "-rc",
                "vbr",
                "-cq",
                "23",
                "-b:v",
                "12M",
                "-maxrate",
                "20M",
                "-bufsize",
                "24M",
            ],
        ),
        "h264_vaapi" => (
            vec!["-vaapi_device", "/dev/dri/renderD128"],
            vec![
                "-vf",
                "format=nv12,hwupload",
                "-c:v",
                "h264_vaapi",
                "-b:v",
                "12M",
            ],
        ),
        "h264_vulkan" => (vec![], vec!["-c:v", "h264_vulkan", "-b:v", "12M"]),
        "h264_videotoolbox" => (vec![], vec!["-c:v", "h264_videotoolbox", "-b:v", "12M"]),
        "h264_qsv" => (vec![], vec!["-c:v", "h264_qsv", "-b:v", "12M"]),
        "h264_amf" => (vec![], vec!["-c:v", "h264_amf", "-b:v", "12M"]),
        "libopenh264" => (
            vec![],
            vec![
                "-c:v",
                "libopenh264",
                "-b:v",
                "8M",
                "-g",
                "120",
                "-pix_fmt",
                "yuv420p",
            ],
        ),
        _ => return None,
    };
    Some(EncoderSpec {
        name: name.to_owned(),
        args: args.into_iter().map(str::to_owned).collect(),
        pre_input: pre_input.into_iter().map(str::to_owned).collect(),
        hardware,
    })
}

fn ffmpeg_encoders() -> Result<String> {
    let output = Command::new("ffmpeg")
        .args(["-hide_banner", "-encoders"])
        .output()
        .context("could not run `ffmpeg`; install FFmpeg 7+ and put it on PATH")?;
    if !output.status.success() {
        bail!("`ffmpeg -encoders` failed with {}", output.status);
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Encodes 64 black frames through a null muxer to prove the encoder works.
fn probe(spec: &EncoderSpec) -> Result<()> {
    let mut command = Command::new("ffmpeg");
    command.args(["-hide_banner", "-loglevel", "error", "-f", "lavfi"]);
    command.args(["-i", "color=c=black:s=320x240:r=30:d=0.1"]);
    command.args(&spec.pre_input);
    command.args(&spec.args);
    command.args(["-frames:v", "3", "-f", "null", "-"]);
    let output = command
        .output()
        .context("could not run the encoder probe")?;
    if !output.status.success() {
        bail!(
            "probe failed: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    Ok(())
}

/// Owns the FFmpeg child plus the frame/recycle channels.
pub struct Encoder {
    tx: SyncSender<Vec<u8>>,
    recycle: Receiver<Vec<u8>>,
    join: JoinHandle<Result<()>>,
}

impl Encoder {
    /// Spawns FFmpeg and a writer thread. `out` is overwritten.
    pub fn spawn(spec: EncoderSpec, width: u32, height: u32, fps: u32, out: &Path) -> Result<Self> {
        let mut command = Command::new("ffmpeg");
        command.args(["-y", "-hide_banner", "-loglevel", "error", "-nostats"]);
        command.args(["-f", "rawvideo", "-pixel_format", "nv12"]);
        command.args([
            "-video_size",
            &format!("{width}x{height}"),
            "-framerate",
            &fps.to_string(),
        ]);
        command.args(["-i", "pipe:0", "-an"]);
        command.args(&spec.pre_input);
        command.args(&spec.args);
        command.args(["-movflags", "+faststart", "-f", "mp4"]);
        command.arg(out);

        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit())
            .spawn()
            .context("could not start FFmpeg")?;
        let stdin = child.stdin.take().context("FFmpeg stdin was not piped")?;

        let (tx, frames) = sync_channel::<Vec<u8>>(2);
        let (recycle_tx, recycle) = sync_channel::<Vec<u8>>(4);
        let join = std::thread::Builder::new()
            .name("nv12-encoder".into())
            .spawn(move || writer_loop(child, stdin, frames, recycle_tx))
            .context("could not spawn the encoder thread")?;

        Ok(Self { tx, recycle, join })
    }

    /// Queues one tight NV12 frame, blocking when the encoder is the bottleneck.
    pub fn send(&self, frame: Vec<u8>) -> Result<()> {
        self.tx
            .send(frame)
            .context("encoder thread stopped accepting frames")
    }

    /// Returns a recycled frame buffer, or `None` when none is available yet.
    pub fn try_recv_recycle(&self) -> Option<Vec<u8>> {
        self.recycle.try_recv().ok()
    }

    /// Closes the stream, waits for FFmpeg and reports its exit status.
    pub fn finish(self) -> Result<()> {
        drop(self.tx);
        self.join
            .join()
            .map_err(|_| anyhow::anyhow!("encoder thread panicked"))??;
        Ok(())
    }
}

fn writer_loop(
    mut child: Child,
    mut stdin: impl Write,
    frames: Receiver<Vec<u8>>,
    recycle: SyncSender<Vec<u8>>,
) -> Result<()> {
    for frame in frames {
        if let Err(error) = stdin.write_all(&frame) {
            let _ = child.kill();
            bail!("FFmpeg stopped reading frames: {error}");
        }
        // The main loop reuses these buffers; a full recycle queue just drops extras.
        let _ = recycle.try_send(frame);
    }
    drop(stdin);
    let status = child.wait().context("could not wait for FFmpeg")?;
    if !status.success() {
        bail!("FFmpeg exited with {status}");
    }
    Ok(())
}
