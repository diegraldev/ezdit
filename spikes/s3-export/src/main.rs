//! Spike S3: offscreen wgpu scene -> NV12 -> FFmpeg H.264 -> MP4.
//!
//! Run with `cargo run --release -- --frames 600 --encoder auto --out out.mp4`.
//! Prints per-stage timings and the achieved realtime multiplier.

#![forbid(unsafe_code)]

mod encoder;
mod gpu;

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use anyhow::{Context, Result, bail};

use encoder::Encoder;
use gpu::Renderer;

const SLOTS: usize = 3;

struct Args {
    frames: u32,
    fps: u32,
    width: u32,
    height: u32,
    encoder: String,
    out: PathBuf,
    dump_first: bool,
}

impl Args {
    fn parse() -> Result<Self> {
        let mut args = std::env::args().skip(1);
        let mut parsed = Self {
            frames: 600,
            fps: 60,
            width: 1920,
            height: 1080,
            encoder: "auto".to_owned(),
            out: PathBuf::from("s3-export.mp4"),
            dump_first: false,
        };
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--frames" => parsed.frames = value(&mut args, "--frames")?.parse()?,
                "--fps" => parsed.fps = value(&mut args, "--fps")?.parse()?,
                "--width" => parsed.width = value(&mut args, "--width")?.parse()?,
                "--height" => parsed.height = value(&mut args, "--height")?.parse()?,
                "--encoder" => parsed.encoder = value(&mut args, "--encoder")?,
                "--out" => parsed.out = PathBuf::from(value(&mut args, "--out")?),
                "--dump-first" => parsed.dump_first = true,
                "--help" | "-h" => {
                    println!(
                        "usage: spike-s3-export [--frames N] [--fps N] [--width N] [--height N] \
                         [--encoder auto|h264_nvenc|h264_vaapi|h264_videotoolbox|libopenh264] \
                         [--out FILE] [--dump-first]"
                    );
                    std::process::exit(0);
                }
                other => bail!("unknown argument `{other}`; try --help"),
            }
        }
        if parsed.frames == 0 || parsed.fps == 0 {
            bail!("--frames and --fps must be non-zero");
        }
        Ok(parsed)
    }
}

fn value(args: &mut impl Iterator<Item = String>, flag: &str) -> Result<String> {
    args.next()
        .with_context(|| format!("{flag} needs a value after it"))
}

struct Run<'a> {
    renderer: Renderer,
    encoder: &'a Encoder,
    pool: Vec<Vec<u8>>,
    readback_us: Vec<f64>,
    dump_path: Option<PathBuf>,
    dumped: bool,
}

impl Run<'_> {
    /// Writes every mapped slot to FFmpeg and recycles its CPU buffer.
    fn drain_ready(&mut self) -> Result<usize> {
        let mut written = 0;
        for slot in 0..SLOTS {
            if !self.renderer.is_ready(slot) {
                continue;
            }
            if self.renderer.failed(slot) {
                bail!("staging buffer mapping failed for slot {slot}");
            }
            let mut buffer = self
                .pool
                .pop()
                .or_else(|| self.encoder.try_recv_recycle())
                .unwrap_or_else(|| vec![0u8; self.renderer.frame_bytes]);
            let latency = self.renderer.write_frame(slot, &mut buffer)?;
            self.readback_us.push(latency);
            if let (Some(path), false) = (&self.dump_path, self.dumped) {
                std::fs::write(path, &buffer)
                    .with_context(|| format!("could not write {}", path.display()))?;
                self.dumped = true;
            }
            self.encoder.send(buffer)?;
            written += 1;
        }
        Ok(written)
    }
}

fn main() -> Result<()> {
    let args = Args::parse()?;
    let spec = encoder::pick_encoder(&args.encoder)?;
    println!(
        "encoder: {} ({})",
        spec.name,
        if spec.hardware {
            "hardware"
        } else {
            "software"
        }
    );

    let setup_started = Instant::now();
    let renderer = Renderer::new(args.width, args.height)?;
    println!("adapter: {}", renderer.adapter_summary);
    let encoder = Encoder::spawn(spec, args.width, args.height, args.fps, &args.out)?;
    println!(
        "setup: {:.0} ms",
        setup_started.elapsed().as_secs_f64() * 1e3
    );

    let frame_bytes = renderer.frame_bytes;
    let mut run = Run {
        renderer,
        encoder: &encoder,
        pool: (0..SLOTS).map(|_| vec![0u8; frame_bytes]).collect(),
        readback_us: Vec::with_capacity(args.frames as usize),
        dump_path: args.dump_first.then(|| args.out.with_extension("nv12")),
        dumped: false,
    };
    let mut submit_us = Vec::with_capacity(args.frames as usize);
    let mut wait_us = 0.0f64;
    let mut max_in_flight = 0usize;

    let started = Instant::now();
    for index in 0..args.frames {
        // Reclaim CPU buffers the encoder finished writing.
        while let Some(buffer) = encoder.try_recv_recycle() {
            run.pool.push(buffer);
        }

        // Wait for a free slot, draining finished frames while we wait.
        while run.renderer.free_slot().is_none() {
            let wait_started = Instant::now();
            run.renderer.poll()?;
            if run.drain_ready()? == 0 {
                run.renderer.wait_idle()?;
                run.drain_ready()?;
            }
            wait_us += wait_started.elapsed().as_secs_f64() * 1e6;
        }
        let slot = run
            .renderer
            .free_slot()
            .context("no free readback slot after waiting")?;

        let time_s = index as f32 / args.fps as f32;
        let timing = run.renderer.submit_frame(slot, time_s)?;
        submit_us.push(timing.submit_us);
        max_in_flight = max_in_flight.max(run.renderer.in_flight());

        // Opportunistically complete earlier frames without blocking this one.
        run.renderer.poll()?;
        run.drain_ready()?;
    }

    // Flush: keep polling until every slot has been written to the encoder.
    while run.renderer.in_flight() > 0 {
        run.renderer.poll()?;
        if run.drain_ready()? == 0 {
            run.renderer.wait_idle()?;
        }
    }
    let encode_wall = started.elapsed();
    let finished_frames = run.readback_us.len();
    let output_fps = finished_frames as f64 / encode_wall.as_secs_f64();
    let realtime = output_fps / f64::from(args.fps);
    let duration = finished_frames as f64 / f64::from(args.fps);
    let readback_avg = mean(&run.readback_us);
    let readback_p95 = percentile(&run.readback_us, 95.0);
    drop(run);
    encoder.finish()?;
    let total_wall = started.elapsed();

    println!("\n--- results ---");
    println!(
        "frames: {finished_frames} ({duration:.2}s @ {} fps)",
        args.fps
    );
    println!(
        "render+encode wall: {:.3}s  end-to-end: {:.3}s",
        encode_wall.as_secs_f64(),
        total_wall.as_secs_f64()
    );
    println!("achieved: {output_fps:.1} fps  ->  {realtime:.2}x realtime");
    println!(
        "cpu record+submit: avg {:.0} us  p95 {:.0} us",
        mean(&submit_us),
        percentile(&submit_us, 95.0)
    );
    println!("gpu readback:      avg {readback_avg:.0} us  p95 {readback_p95:.0} us");
    println!(
        "free-slot waits:   {:.0} ms total  | max in flight: {max_in_flight}",
        wait_us / 1e3
    );
    let size = std::fs::metadata(&args.out)
        .map(|meta| meta.len())
        .unwrap_or_default();
    println!(
        "output: {} ({:.2} MiB)",
        args.out.display(),
        size as f64 / (1024.0 * 1024.0)
    );

    probe_output(&args.out)?;

    if realtime < 1.0 {
        bail!("below 1x realtime ({realtime:.2}x)");
    }
    Ok(())
}

fn probe_output(path: &Path) -> Result<()> {
    let output = Command::new("ffprobe")
        .args([
            "-v",
            "error",
            "-show_entries",
            "stream=codec_name,width,height,pix_fmt,r_frame_rate,nb_frames:format=duration,size,bit_rate",
            "-of",
            "default=noprint_wrappers=1",
        ])
        .arg(path)
        .output()
        .context("could not run ffprobe")?;
    if !output.status.success() {
        bail!(
            "ffprobe rejected the output: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        );
    }
    println!(
        "ffprobe:\n{}",
        String::from_utf8_lossy(&output.stdout).trim()
    );
    Ok(())
}

fn mean(values: &[f64]) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    values.iter().sum::<f64>() / values.len() as f64
}

fn percentile(values: &[f64], pct: f64) -> f64 {
    if values.is_empty() {
        return 0.0;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let index = ((pct / 100.0) * (sorted.len() - 1) as f64).round() as usize;
    sorted[index.min(sorted.len() - 1)]
}
