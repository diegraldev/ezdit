//! FFmpeg decode → NV12 → Rune `NativeSurface` for the S1 preview spike.
//!
//! Decoding runs on one worker thread. It never touches Rune's UI thread; it only
//! pushes finished NV12 planes into the lock-free handoff Rune's surface already
//! provides. Every metric printed by `--bench` measures that exact path.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::{Context as _, Result, bail};
use ffmpeg::format::Pixel;
use ffmpeg::media::Type;
use ffmpeg::software::scaling::{Context as Scaler, Flags};
use ffmpeg::util::frame::video::Video;
use ffmpeg_next as ffmpeg;
use rune::NativeSurface;
use rune::native_surface::{ByteFrame, ColorInfo, Format, Matrix, Transfer};

/// What the decoder learned about the file.
#[derive(Clone, Debug, Default)]
pub struct Probe {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration: f64,
    pub codec: String,
    pub name: String,
}

impl Probe {
    /// One line for the HUD and the bench report.
    pub fn summary(&self) -> String {
        format!(
            "{}x{} · {:.1} fps · {:.1} s · {}",
            self.width, self.height, self.fps, self.duration, self.codec
        )
    }
}

/// State shared between the decode thread and every Rune view.
#[derive(Default)]
pub struct Shared {
    paused: AtomicBool,
    seek_to_ms: AtomicU32,
    seek_flag: AtomicBool,
    frames: AtomicU64,
    shown_ms: AtomicU32,
    decode_ms_avg: AtomicU32,
    decode_ms_max: AtomicU32,
    last_error: Mutex<Option<String>>,
    probe: Mutex<Option<Probe>>,
}

impl Shared {
    pub fn is_paused(&self) -> bool {
        self.paused.load(Ordering::Relaxed)
    }

    pub fn toggle_pause(&self) -> bool {
        let next = !self.is_paused();
        self.paused.store(next, Ordering::Relaxed);
        next
    }

    pub fn seek(&self, seconds: f64) {
        let ms = (seconds.max(0.0) * 1000.0).round() as u32;
        self.seek_to_ms.store(ms, Ordering::Relaxed);
        self.seek_flag.store(true, Ordering::Release);
    }

    fn take_seek(&self) -> Option<f64> {
        if self.seek_flag.swap(false, Ordering::AcqRel) {
            Some(f64::from(self.seek_to_ms.load(Ordering::Relaxed)) / 1000.0)
        } else {
            None
        }
    }

    fn record(&self, pts: f64, decode_ms: f32) {
        let n = self.frames.fetch_add(1, Ordering::Relaxed) + 1;
        self.shown_ms
            .store((pts.max(0.0) * 1000.0) as u32, Ordering::Relaxed);
        let old = f32::from_bits(self.decode_ms_avg.load(Ordering::Relaxed));
        let avg = if n == 1 {
            decode_ms
        } else {
            old + (decode_ms - old) / n as f32
        };
        self.decode_ms_avg.store(avg.to_bits(), Ordering::Relaxed);
        let max = f32::from_bits(self.decode_ms_max.load(Ordering::Relaxed)).max(decode_ms);
        self.decode_ms_max.store(max.to_bits(), Ordering::Relaxed);
    }

    fn fail(&self, message: String) {
        *self.last_error.lock().unwrap_or_else(|e| e.into_inner()) = Some(message);
    }

    pub fn set_probe(&self, probe: Probe) {
        *self.probe.lock().unwrap_or_else(|e| e.into_inner()) = Some(probe);
    }

    pub fn error(&self) -> Option<String> {
        self.last_error
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn probe(&self) -> Option<Probe> {
        self.probe.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// `(frames, shown seconds, average decode ms, max decode ms)`.
    pub fn stats(&self) -> (u64, f64, f32, f32) {
        (
            self.frames.load(Ordering::Relaxed),
            f64::from(self.shown_ms.load(Ordering::Relaxed)) / 1000.0,
            f32::from_bits(self.decode_ms_avg.load(Ordering::Relaxed)),
            f32::from_bits(self.decode_ms_max.load(Ordering::Relaxed)),
        )
    }
}

/// A decoded frame, converted on the decode thread.
struct Nv12 {
    frame: ByteFrame,
    pts: f64,
}

struct Session {
    input: ffmpeg::format::context::Input,
    decoder: ffmpeg::decoder::Video,
    scaler: Scaler,
    stream_index: usize,
    time_base: f64,
    decoded: Video,
    converted: Video,
    probe: Probe,
    eof: bool,
}

fn open(path: &Path) -> Result<Session> {
    ffmpeg::init().context("initialising FFmpeg")?;
    let input =
        ffmpeg::format::input(&path).with_context(|| format!("opening {}", path.display()))?;
    let (stream_index, time_base, params, rate, duration) = {
        let stream = input
            .streams()
            .best(Type::Video)
            .with_context(|| format!("{} has no video stream", path.display()))?;
        let time_base = f64::from(stream.time_base());
        let rate = f64::from(stream.avg_frame_rate());
        let duration = stream.duration() as f64 * time_base;
        (
            stream.index(),
            time_base,
            stream.parameters(),
            rate,
            duration,
        )
    };

    let decoder = ffmpeg::codec::context::Context::from_parameters(params)?
        .decoder()
        .video()
        .context("opening the video decoder")?;

    let width = even(decoder.width());
    let height = even(decoder.height());
    let scaler = Scaler::get(
        decoder.format(),
        decoder.width(),
        decoder.height(),
        Pixel::NV12,
        width,
        height,
        Flags::BILINEAR,
    )
    .context("creating the NV12 converter")?;

    let fps = if rate.is_finite() && rate > 0.0 {
        rate
    } else {
        30.0
    };
    let probe = Probe {
        width: decoder.width(),
        height: decoder.height(),
        fps,
        duration,
        codec: match decoder.codec().map(|c| c.id()) {
            Some(ffmpeg::codec::Id::H264) => "H.264".to_string(),
            Some(ffmpeg::codec::Id::HEVC) => "HEVC".to_string(),
            Some(ffmpeg::codec::Id::VP9) => "VP9".to_string(),
            Some(ffmpeg::codec::Id::AV1) => "AV1".to_string(),
            _ => "video".to_string(),
        },
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
    };
    tracing::info!(
        file = %path.display(),
        width = probe.width,
        height = probe.height,
        fps = probe.fps,
        duration = probe.duration,
        time_base = time_base,
        "media opened (software decode)"
    );
    Ok(Session {
        input,
        decoder,
        scaler,
        stream_index,
        time_base,
        decoded: Video::empty(),
        converted: Video::empty(),
        probe,
        eof: false,
    })
}

fn even(v: u32) -> u32 {
    v & !1
}

impl Session {
    fn seek(&mut self, seconds: f64) -> Result<()> {
        let ts = (seconds * 1_000_000.0).round() as i64;
        self.input.seek(ts, ..ts.max(1)).context("seeking")?;
        self.decoder.flush();
        self.eof = false;
        Ok(())
    }

    /// Next decoded frame as packed NV12, or `None` at end of file.
    fn next(&mut self) -> Result<Option<Nv12>> {
        loop {
            match self.decoder.receive_frame(&mut self.decoded) {
                Ok(()) => {
                    self.scaler
                        .run(&self.decoded, &mut self.converted)
                        .context("converting to NV12")?;
                    let pts = self
                        .decoded
                        .pts()
                        .map(|p| p as f64 * self.time_base)
                        .unwrap_or(0.0);
                    return Ok(Some(Nv12 {
                        frame: pack_nv12(&self.converted),
                        pts,
                    }));
                }
                Err(ffmpeg::Error::Eof) => return Ok(None),
                Err(e) if is_again(&e) => {
                    if self.eof {
                        return Ok(None);
                    }
                    match self.input.packets().next() {
                        Some((stream, packet)) => {
                            if stream.index() == self.stream_index {
                                self.decoder.send_packet(&packet)?;
                            }
                        }
                        None => {
                            self.decoder.send_eof()?;
                            self.eof = true;
                        }
                    }
                }
                Err(e) => return Err(e).context("decoding"),
            }
        }
    }
}

fn is_again(e: &ffmpeg::Error) -> bool {
    matches!(e, ffmpeg::Error::Other { errno } if *errno == ffmpeg::util::error::EAGAIN)
}

/// Copies swscale planes (which carry stride padding) into Rune's packed NV12.
fn pack_nv12(frame: &Video) -> ByteFrame {
    let (w, h) = (frame.width() as usize, frame.height() as usize);
    let mut y = Vec::with_capacity(w * h);
    for row in 0..h {
        let start = row * frame.stride(0);
        y.extend_from_slice(&frame.data(0)[start..start + w]);
    }
    let mut uv = Vec::with_capacity(w * h / 2);
    for row in 0..h / 2 {
        let start = row * frame.stride(1);
        uv.extend_from_slice(&frame.data(1)[start..start + w]);
    }
    ByteFrame {
        width: w as u32,
        height: h as u32,
        format: Format::Nv12Video,
        color: ColorInfo {
            matrix: Matrix::Bt709,
            transfer: Transfer::Bt709,
        },
        planes: [y, uv],
    }
}

/// Starts the paced playback loop. Returns once the thread is spawned.
pub fn spawn(path: PathBuf, surface: NativeSurface, shared: Arc<Shared>) -> thread::JoinHandle<()> {
    thread::spawn(move || {
        if let Err(e) = play(&path, &surface, &shared) {
            tracing::error!(error = %e, "playback stopped");
            shared.fail(format!("{e:#}"));
        }
    })
}

fn play(path: &Path, surface: &NativeSurface, shared: &Shared) -> Result<()> {
    let mut session = open(path)?;
    shared.set_probe(session.probe.clone());
    let period = Duration::from_secs_f64(1.0 / session.probe.fps.clamp(1.0, 240.0));
    let mut due = Instant::now();
    let mut first = true;

    loop {
        let mut fresh = false;
        if let Some(t) = shared.take_seek() {
            session.seek(t)?;
            due = Instant::now();
            fresh = true;
        }
        if shared.is_paused() && !fresh {
            thread::sleep(Duration::from_millis(8));
            due = Instant::now();
            continue;
        }

        let started = Instant::now();
        let Some(frame) = session.next()? else {
            session.seek(0.0)?;
            due = Instant::now();
            first = true;
            continue;
        };
        let decode_ms = started.elapsed().as_secs_f32() * 1000.0;

        if first {
            due = Instant::now();
            first = false;
        }
        let now = Instant::now();
        if due > now {
            thread::sleep(due - now);
        } else if now.duration_since(due) > Duration::from_millis(250) {
            // A long seek or a slow decode: re-anchor instead of fast-forwarding.
            due = now;
        }
        let frame_id = shared.frames.load(Ordering::Relaxed) + 1;
        surface
            .push_bytes(frame.frame, frame_id)
            .map_err(|e| anyhow::anyhow!("Rune rejected the frame: {e}"))?;
        shared.record(frame.pts, decode_ms);
        due += period;

        // A seek while paused shows exactly one frame, then waits.
        if shared.is_paused() {
            thread::sleep(Duration::from_millis(8));
        }
    }
}

/// Decodes exactly one frame for a deterministic headless snapshot.
pub fn first_frame(path: &Path, surface: &NativeSurface) -> Result<Probe> {
    let mut session = open(path)?;
    let probe = session.probe.clone();
    if let Some(frame) = session.next()? {
        surface
            .push_bytes(frame.frame, 1)
            .map_err(|e| anyhow::anyhow!("Rune rejected the frame: {e}"))?;
    }
    Ok(probe)
}

/// A static synthetic frame so `--snap` / `--tree` work without a media file.
pub fn push_synthetic(surface: &NativeSurface, phase: u64) {
    if let Err(e) = surface.push_bytes(rune::native_surface::synthetic(1280, 720, phase), phase + 1)
    {
        tracing::error!(error = %e, "pushing the synthetic frame failed");
    }
}

/// Decode-only bench: throughput, decode cost and scrub latency on a real file.
pub fn bench(path: &Path) -> Result<()> {
    let mut session = open(path)?;
    let probe = session.probe.clone();
    println!("file:   {}", probe.summary());

    // Pass 1: per-frame demux+decode+NV12 conversion cost and total throughput.
    let cpu0 = cpu_ticks();
    let started = Instant::now();
    let mut frames = 0u64;
    let mut decode_total = 0f64;
    let mut decode_max = 0f64;
    while let Some(frame) = session.next()? {
        let ms = started.elapsed().as_secs_f64() * 1000.0 - decode_total;
        decode_total += ms;
        decode_max = decode_max.max(ms);
        let _ = frame;
        frames += 1;
    }
    let wall = started.elapsed().as_secs_f64();
    let cpu = cpu_ticks().saturating_sub(cpu0) as f64 / clock_ticks() as f64;
    println!(
        "decode: {frames} frames in {wall:.2} s = {:.1} fps · {:.1}% of one core",
        frames as f64 / wall,
        cpu / wall * 100.0
    );
    if frames > 0 {
        println!(
            "frame:  avg {:.2} ms · max {:.2} ms (demux + decode + NV12 pack)",
            decode_total / frames as f64,
            decode_max
        );
    }

    // Scrub latency: seek + decode until the target timestamp is reached.
    let duration = probe.duration.max(1.0);
    let mut samples = Vec::new();
    for i in 0..20 {
        let target = duration * (i as f64 * 0.37).fract();
        let t0 = Instant::now();
        session.seek(target)?;
        while let Some(f) = session.next()? {
            if f.pts + 0.5 / probe.fps >= target {
                break;
            }
        }
        samples.push(t0.elapsed().as_secs_f64() * 1000.0);
    }
    samples.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p = |q: f64| samples[((samples.len() - 1) as f64 * q).round() as usize];
    println!(
        "scrub:  p50 {:.1} ms · p95 {:.1} ms · max {:.1} ms (seek + first frame)",
        p(0.5),
        p(0.95),
        p(1.0)
    );
    match std::process::Command::new("ffmpeg")
        .args(["-hide_banner", "-hwaccels"])
        .output()
    {
        Ok(out) => println!(
            "hwaccels on this host: {}",
            String::from_utf8_lossy(&out.stdout)
                .trim()
                .replace('\n', ", ")
        ),
        Err(e) => println!("hwaccels: ffmpeg CLI unavailable ({e})"),
    }
    println!("note:   ffmpeg-next 9.1 has no hwaccel API; this run decoded on the CPU");
    Ok(())
}

fn clock_ticks() -> u64 {
    // sysconf(_SC_CLK_TCK) is 100 on Linux; avoid libc for this throwaway spike.
    100
}

fn cpu_ticks() -> u64 {
    let Ok(stat) = std::fs::read_to_string("/proc/self/stat") else {
        return 0;
    };
    let Some(rest) = stat.rsplit_once(')').map(|(_, r)| r) else {
        return 0;
    };
    let fields: Vec<&str> = rest.split_whitespace().collect();
    let utime = fields
        .get(11)
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    let stime = fields
        .get(12)
        .and_then(|v| v.parse::<u64>().ok())
        .unwrap_or(0);
    utime + stime
}

/// Parses the spike's own flags; everything else belongs to Rune's headless CLI.
pub fn media_arg(args: &[String]) -> Option<PathBuf> {
    if let Some(path) = args.iter().find_map(|a| a.strip_prefix("--media=")) {
        return Some(PathBuf::from(path));
    }
    args.iter()
        .position(|a| a == "--media")
        .and_then(|i| args.get(i + 1))
        .map(PathBuf::from)
}

pub fn ensure_media(path: &Path) -> Result<()> {
    if !path.exists() {
        bail!("media file {} does not exist", path.display());
    }
    Ok(())
}
