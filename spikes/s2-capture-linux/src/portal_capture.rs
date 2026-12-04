//! Portal + PipeWire capture with cursor metadata, fed to FFmpeg as a
//! fragmented MP4.
//!
//! Linux path under evaluation:
//! `xdg-desktop-portal.ScreenCast` (CursorMode::METADATA) → OwnedFd →
//! `pw::stream` → raw BGRx frames on stdin → h264_nvenc + AAC → fMP4.
//!
//! Cursor metadata (`SPA_META_Cursor`) gives stream-relative positions; adding
//! the portal stream origin yields absolute compositor coordinates. Clicks come
//! from evdev because the portal only reports position/visibility.

use std::cell::RefCell;
use std::io::Write;
use std::os::fd::OwnedFd;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::rc::Rc;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use ashpd::desktop::PersistMode;
use ashpd::desktop::screencast::{CursorMode, Screencast, SelectSourcesOptions, SourceType};
use pipewire as pw;
use pw::spa;

use crate::{CaptureStats, CursorSample, RecordOptions};

struct PortalStream {
    node_id: u32,
    origin: (i32, i32),
    size: (i32, i32),
    fd: OwnedFd,
    // Keep the portal session and proxy alive for the lifetime of the stream;
    // dropping the session closes the remote node.
    _proxy: Screencast,
    _session: ashpd::desktop::Session<Screencast>,
}

async fn open_portal() -> Result<PortalStream> {
    let proxy = Screencast::new()
        .await
        .context("connecting to ScreenCast portal")?;
    let modes = proxy
        .available_cursor_modes()
        .await
        .unwrap_or(CursorMode::EMBEDDED);
    if !modes.contains(CursorMode::METADATA) {
        anyhow::bail!(
            "portal does not offer CursorMode::METADATA (available bits {:#b})",
            modes.bits()
        );
    }
    let session = proxy.create_session(Default::default()).await?;
    proxy
        .select_sources(
            &session,
            SelectSourcesOptions::default()
                .set_cursor_mode(CursorMode::METADATA)
                .set_sources(SourceType::MONITOR)
                .set_multiple(false)
                .set_restore_token(None)
                .set_persist_mode(PersistMode::DoNot),
        )
        .await?;

    // The portal shows a picker; fail with a readable message instead of hanging.
    let response = tokio::time::timeout(
        Duration::from_secs(120),
        proxy.start(&session, None, Default::default()),
    )
    .await
    .context("portal picker timed out after 120 s")??
    .response()?;
    let stream = response
        .streams()
        .first()
        .context("portal returned no streams")?
        .to_owned();
    let fd = proxy
        .open_pipe_wire_remote(&session, Default::default())
        .await
        .context("OpenPipeWireRemote failed")?;

    Ok(PortalStream {
        node_id: stream.pipe_wire_node_id(),
        origin: stream.position().unwrap_or((0, 0)),
        size: stream.size().unwrap_or((0, 0)),
        fd,
        _proxy: proxy,
        _session: session,
    })
}

pub async fn record(options: RecordOptions) -> Result<()> {
    let portal = open_portal().await?;
    tracing::info!(
        "portal stream: node={} origin={:?} size={:?}",
        portal.node_id,
        portal.origin,
        portal.size
    );

    let evdev_seconds = options.seconds + 2;
    let clicks_handle =
        std::thread::spawn(move || crate::evdev_monitor::monitor(evdev_seconds, None));

    let result = capture(portal, &options);
    let clicks = clicks_handle
        .join()
        .map_err(|_| anyhow::anyhow!("evdev monitor thread panicked"))??;
    let mut stats = result?;
    stats.clicks = clicks;
    stats.encoder = options.encoder.clone();
    stats.audio = options.audio;

    let json = serde_json::to_string_pretty(&stats)?;
    if let Some(out) = &options.out {
        let sidecar = out.with_extension("json");
        std::fs::write(&sidecar, &json)
            .with_context(|| format!("writing {}", sidecar.display()))?;
        tracing::info!("wrote {}", sidecar.display());
    }
    println!("{json}");
    Ok(())
}

struct State {
    stream_origin: (i32, i32),
    seconds: u64,
    output: Option<PathBuf>,
    encoder: String,
    audio: bool,
    kill_at: Option<u64>,
    child: Option<Child>,
    width: u32,
    height: u32,
    pix_fmt: String,
    pixel_bytes: usize,
    scratch: Vec<u8>,
    frames: u64,
    duplicate_frames: u64,
    written: u64,
    process_calls: u64,
    first: Option<Instant>,
    first_pts_ms: f64,
    last_pts_ms: f64,
    cursor_samples: Vec<CursorSample>,
    last_cursor: Option<(f64, f64, bool)>,
    audio_started: bool,
}

impl State {
    fn elapsed(&self) -> Duration {
        self.first.map(|t| t.elapsed()).unwrap_or_default()
    }

    fn start_encoder(&mut self) -> Result<()> {
        let Some(out) = &self.output else {
            self.audio_started = self.audio;
            return Ok(());
        };
        let mut command = Command::new("ffmpeg");
        command.args([
            "-y",
            "-hide_banner",
            "-loglevel",
            "warning",
            "-f",
            "rawvideo",
            "-pix_fmt",
            &self.pix_fmt,
            "-s",
            &format!("{}x{}", self.width, self.height),
            "-r",
            "60",
            "-i",
            "pipe:0",
        ]);

        if self.audio {
            let (monitor, mic) = audio_sources();
            command
                .args(["-f", "pulse", "-i", &monitor, "-f", "pulse", "-i", &mic])
                .args([
                    "-filter_complex",
                    "[1:a][2:a]amix=inputs=2:normalize=0[a]",
                    "-map",
                    "0:v",
                    "-map",
                    "[a]",
                ]);
            self.audio_started = true;
        } else {
            command.args(["-map", "0:v"]);
        }

        if self.encoder.contains("nvenc") {
            command.args([
                "-c:v",
                &self.encoder,
                "-preset",
                "p4",
                "-tune",
                "ll",
                "-rc",
                "cbr",
                "-b:v",
                "8M",
            ]);
        } else if self.encoder.contains("vaapi") {
            command.args(["-c:v", &self.encoder, "-b:v", "8M"]);
        } else {
            command.args(["-c:v", &self.encoder, "-preset", "veryfast", "-b:v", "8M"]);
        }
        command.args([
            "-shortest",
            "-t",
            &self.seconds.to_string(),
            "-pix_fmt",
            "yuv420p",
            "-g",
            "60",
            "-c:a",
            "aac",
            "-b:a",
            "160k",
            "-movflags",
            "+frag_keyframe+empty_moov+default_base_moof",
            "-f",
            "mp4",
        ]);
        command
            .arg(out)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::inherit());

        let child = command.spawn().context("spawning ffmpeg")?;
        if let Some(seconds) = self.kill_at {
            let pid = child.id();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(seconds));
                eprintln!("kill-at: SIGKILL ffmpeg pid {pid} (simulating an app crash)");
                let _ = Command::new("kill").args(["-9", &pid.to_string()]).status();
                std::process::exit(137);
            });
        }
        self.child = Some(child);
        Ok(())
    }

    fn write_frame(&mut self, frame: &[u8], row_bytes: usize, stride: usize) -> Result<()> {
        let target = (self.elapsed().as_secs_f64() * 60.0).floor() as u64;
        let repeats = target.saturating_sub(self.written).clamp(1, 120);
        self.duplicate_frames += repeats.saturating_sub(1);

        let Some(child) = self.child.as_mut() else {
            self.written += repeats;
            return Ok(());
        };
        let Some(stdin) = child.stdin.as_mut() else {
            return Ok(());
        };

        let height = self.height as usize;
        let contiguous = stride == row_bytes && frame.len() >= row_bytes * height;
        if contiguous {
            for _ in 0..repeats {
                stdin.write_all(&frame[..row_bytes * height])?;
            }
        } else {
            self.scratch.clear();
            let stride = stride.max(row_bytes);
            for row in 0..height {
                let start = row * stride;
                let end = (start + row_bytes).min(frame.len());
                if start >= end {
                    break;
                }
                self.scratch.extend_from_slice(&frame[start..end]);
            }
            for _ in 0..repeats {
                stdin.write_all(&self.scratch)?;
            }
        }
        self.written += repeats;
        Ok(())
    }

    fn finish(&mut self) -> Result<CaptureStats> {
        if let Some(child) = self.child.as_mut() {
            drop(child.stdin.take());
            let status = child.wait().context("waiting for ffmpeg")?;
            if !status.success() {
                anyhow::bail!("ffmpeg exited with {status}");
            }
        }
        let elapsed_ms = self.elapsed().as_millis() as u64;
        Ok(CaptureStats {
            width: self.width,
            height: self.height,
            format: self.pix_fmt.clone(),
            frames: self.frames,
            duplicate_frames: self.duplicate_frames,
            elapsed_ms,
            first_pts_ms: self.first_pts_ms,
            last_pts_ms: self.last_pts_ms,
            cursor_samples: std::mem::take(&mut self.cursor_samples),
            clicks: Vec::new(),
            encoder: self.encoder.clone(),
            audio: self.audio,
            output: self.output.as_ref().map(|p| p.display().to_string()),
        })
    }
}

fn capture(portal: PortalStream, options: &RecordOptions) -> Result<CaptureStats> {
    let output = options
        .out
        .clone()
        .or_else(|| Some(PathBuf::from("spike-s2-l.mp4")))
        .filter(|_| options.write);
    let state = Rc::new(RefCell::new(State {
        stream_origin: portal.origin,
        seconds: options.seconds,
        output,
        encoder: options.encoder.clone(),
        audio: options.audio,
        kill_at: options.kill_at,
        child: None,
        width: 0,
        height: 0,
        pix_fmt: "bgr0".to_string(),
        pixel_bytes: 4,
        scratch: Vec::new(),
        frames: 0,
        duplicate_frames: 0,
        written: 0,
        process_calls: 0,
        first: None,
        first_pts_ms: 0.0,
        last_pts_ms: 0.0,
        cursor_samples: Vec::new(),
        last_cursor: None,
        audio_started: false,
    }));

    pw::init();
    let mainloop = pw::main_loop::MainLoopRc::new(None)?;
    let context = pw::context::ContextRc::new(&mainloop, None)?;
    let core = context.connect_fd(portal.fd, None)?;
    let stream = pw::stream::StreamBox::new(
        &core,
        "ezdit-capture-spike",
        pw::properties::properties! {
            *pw::keys::MEDIA_TYPE => "Video",
            *pw::keys::MEDIA_CATEGORY => "Capture",
            *pw::keys::MEDIA_ROLE => "Screen",
        },
    )?;

    let param_state = state.clone();
    let process_state = state.clone();
    let _listener = stream
        .add_local_listener_with_user_data(())
        .state_changed(|_, _, old, new| {
            tracing::debug!("pipewire state {old:?} -> {new:?}");
        })
        .param_changed(move |_, _, id, param| {
            if id != spa::param::ParamType::Format.as_raw() {
                return;
            }
            let Some(param) = param else { return };
            let Ok((media_type, subtype)) = spa::param::format_utils::parse_format(param) else {
                return;
            };
            if media_type != spa::param::format::MediaType::Video
                || subtype != spa::param::format::MediaSubtype::Raw
            {
                return;
            }
            let mut info = spa::param::video::VideoInfoRaw::default();
            if let Err(err) = info.parse(param) {
                tracing::warn!("parsing video format: {err}");
                return;
            }
            let format = info.format();
            let pix_fmt = match format {
                spa::param::video::VideoFormat::BGRx => "bgr0",
                spa::param::video::VideoFormat::BGRA => "bgra",
                spa::param::video::VideoFormat::RGBx => "rgb0",
                spa::param::video::VideoFormat::RGB => "rgb24",
                spa::param::video::VideoFormat::I420 => "yuv420p",
                spa::param::video::VideoFormat::YUY2 => "yuyv422",
                other => {
                    tracing::warn!("unsupported pipewire format {other:?}");
                    return;
                }
            };
            let mut st = param_state.borrow_mut();
            st.width = info.size().width;
            st.height = info.size().height;
            st.pix_fmt = pix_fmt.to_string();
            st.pixel_bytes = match pix_fmt {
                "rgb24" => 3,
                _ => 4,
            };
            tracing::info!(
                "negotiated {}x{} {:?} ({pix_fmt}), fps {}/{}",
                st.width,
                st.height,
                format,
                info.framerate().num,
                info.framerate().denom
            );
            if let Err(err) = st.start_encoder() {
                tracing::error!("starting ffmpeg: {err:#}");
            }
        })
        .process(move |stream, _| {
            let Some(mut buffer) = stream.dequeue_buffer() else {
                let mut st = process_state.borrow_mut();
                st.process_calls += 1;
                if st.process_calls % 300 == 1 {
                    tracing::info!("process ticks={} but no buffer yet", st.process_calls);
                }
                return;
            };
            let mut st = process_state.borrow_mut();
            st.process_calls += 1;
            if st.process_calls == 1 {
                tracing::info!("first process tick with a buffer");
            }
            if st.width == 0 || st.height == 0 {
                return;
            }

            let (pts_ms, cursor) = {
                let header = buffer.find_meta::<spa::buffer::meta::MetaHeader>();
                let pts_ms = header.map(|h| h.pts() as f64 / 1e6).unwrap_or(0.0);
                let cursor = buffer
                    .find_meta::<spa::buffer::meta::MetaCursor>()
                    .map(|c| {
                        let pos = c.position();
                        (
                            f64::from(pos.x) + f64::from(st.stream_origin.0),
                            f64::from(pos.y) + f64::from(st.stream_origin.1),
                            c.is_valid(),
                        )
                    });
                (pts_ms, cursor)
            };

            if let Some((x, y, visible)) = cursor
                && st.last_cursor != Some((x, y, visible))
            {
                st.last_cursor = Some((x, y, visible));
                let t_ms = st.elapsed().as_millis() as u64;
                st.cursor_samples.push(CursorSample {
                    t_ms,
                    x,
                    y,
                    visible,
                });
            }

            let datas = buffer.datas_mut();
            if datas.is_empty() {
                return;
            }
            let data_len = datas.len();
            let data = &mut datas[0];
            let chunk_size = data.chunk().size();
            let chunk_stride = data.chunk().stride();
            let chunk_offset = data.chunk().offset();
            if st.process_calls == 1 {
                tracing::info!(
                    "buffer datas={} size={} stride={} offset={} maxsize={}",
                    data_len,
                    chunk_size,
                    chunk_stride,
                    chunk_offset,
                    data.data().map(|d| d.len()).unwrap_or(0)
                );
            }
            let (offset, size, stride) = (
                chunk_offset as usize,
                chunk_size as usize,
                chunk_stride.unsigned_abs() as usize,
            );
            if size == 0 {
                return;
            }
            let Some(bytes) = data.data() else {
                // DMA-BUF path: niri exports linear BGRx buffers as dmabuf fds
                // with no CPU mapping; try mmap on the fd.
                let fd = data.fd();
                let row_bytes = st.width as usize * st.pixel_bytes;
                let len = row_bytes * st.height as usize;
                if fd < 0 || len == 0 {
                    return;
                }
                // SAFETY: `fd` is the live dmabuf fd owned by the PipeWire
                // buffer (valid for this callback), and `len` is the computed
                // size of one linear BGRx frame; mmap only reads it.
                let ptr = unsafe {
                    libc::mmap(
                        std::ptr::null_mut(),
                        len,
                        libc::PROT_READ,
                        libc::MAP_SHARED,
                        fd,
                        0,
                    )
                };
                if ptr == libc::MAP_FAILED {
                    if st.frames == 0 {
                        tracing::warn!("dmabuf mmap failed (fd {fd}, {len} bytes)");
                    }
                    return;
                }
                // SAFETY: `ptr` is the successful mmap above, valid for `len`
                // bytes and outliving this borrow (unmapped before return).
                let frame = unsafe { std::slice::from_raw_parts(ptr as *const u8, len) };
                if st.first.is_none() {
                    st.first = Some(Instant::now());
                    st.first_pts_ms = pts_ms;
                }
                st.last_pts_ms = pts_ms;
                st.frames += 1;
                if let Err(err) = st.write_frame(frame, row_bytes, row_bytes) {
                    tracing::error!("writing frame to ffmpeg: {err}");
                }
                // SAFETY: unmapping exactly the region mapped above, after the
                // last read through `frame`.
                unsafe {
                    libc::munmap(ptr, len);
                }
                return;
            };
            let end = (offset + size).min(bytes.len());
            if offset >= end {
                return;
            }
            let frame = &bytes[offset..end];
            let row_bytes = st.width as usize * st.pixel_bytes;

            if st.first.is_none() {
                st.first = Some(Instant::now());
                st.first_pts_ms = pts_ms;
            }
            st.last_pts_ms = pts_ms;
            st.frames += 1;
            if let Err(err) = st.write_frame(frame, row_bytes, stride) {
                tracing::error!("writing frame to ffmpeg: {err}");
            }
        })
        .register()?;

    let format_object = pw::spa::pod::object!(
        pw::spa::utils::SpaTypes::ObjectParamFormat,
        pw::spa::param::ParamType::EnumFormat,
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::MediaType,
            Id,
            pw::spa::param::format::MediaType::Video
        ),
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::MediaSubtype,
            Id,
            pw::spa::param::format::MediaSubtype::Raw
        ),
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::VideoFormat,
            Id,
            pw::spa::param::video::VideoFormat::BGRx
        ),
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::VideoModifier,
            Long,
            0i64
        ),
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::VideoMaxFramerate,
            Fraction,
            pw::spa::utils::Fraction { num: 60, denom: 1 }
        ),
        pw::spa::pod::property!(
            pw::spa::param::format::FormatProperties::VideoSize,
            Choice,
            Range,
            Rectangle,
            pw::spa::utils::Rectangle {
                width: 1920,
                height: 1080
            },
            pw::spa::utils::Rectangle {
                width: 1920,
                height: 1080
            },
            pw::spa::utils::Rectangle {
                width: 1920,
                height: 1080
            }
        ),
    );
    let values: Vec<u8> = pw::spa::pod::serialize::PodSerializer::serialize(
        std::io::Cursor::new(Vec::new()),
        &pw::spa::pod::Value::Object(format_object),
    )
    .map_err(|err| anyhow::anyhow!("serialising format pod: {err:?}"))?
    .0
    .into_inner();
    let pod = spa::pod::Pod::from_bytes(&values).context("reading serialised pod")?;

    let metas_object = pw::spa::pod::object!(
        pw::spa::utils::SpaTypes::ObjectParamMeta,
        pw::spa::param::ParamType::Meta,
        pw::spa::pod::Property::new(
            pw::spa::sys::SPA_PARAM_META_type,
            pw::spa::pod::Value::Id(pw::spa::utils::Id(pw::spa::sys::SPA_META_Header))
        ),
        pw::spa::pod::Property::new(
            pw::spa::sys::SPA_PARAM_META_size,
            pw::spa::pod::Value::Int(std::mem::size_of::<pw::spa::sys::spa_meta_header>() as i32)
        ),
        pw::spa::pod::Property::new(
            pw::spa::sys::SPA_PARAM_META_type,
            pw::spa::pod::Value::Id(pw::spa::utils::Id(pw::spa::sys::SPA_META_Cursor))
        ),
        pw::spa::pod::Property::new(
            pw::spa::sys::SPA_PARAM_META_size,
            pw::spa::pod::Value::Int(std::mem::size_of::<pw::spa::sys::spa_meta_cursor>() as i32)
        ),
    );
    let metas_values: Vec<u8> = pw::spa::pod::serialize::PodSerializer::serialize(
        std::io::Cursor::new(Vec::new()),
        &pw::spa::pod::Value::Object(metas_object),
    )
    .map_err(|err| anyhow::anyhow!("serialising meta pod: {err:?}"))?
    .0
    .into_inner();
    let metas_pod = spa::pod::Pod::from_bytes(&metas_values).context("reading meta pod")?;

    stream.connect(
        spa::utils::Direction::Input,
        Some(portal.node_id),
        pw::stream::StreamFlags::AUTOCONNECT | pw::stream::StreamFlags::MAP_BUFFERS,
        &mut [pod, metas_pod],
    )?;

    let quit_loop = mainloop.clone();
    let timer = mainloop.loop_().add_timer(move |_| quit_loop.quit());
    timer
        .update_timer(Some(Duration::from_secs(options.seconds)), None)
        .into_result()
        .map_err(|err| anyhow::anyhow!("arming stop timer: {err}"))?;

    tracing::info!("capturing for {} s", options.seconds);
    mainloop.run();

    drop(timer);
    drop(_listener);
    drop(stream);
    let stats = state.borrow_mut().finish()?;
    tracing::info!(
        "captured {} frames ({} duplicated), {} cursor samples",
        stats.frames,
        stats.duplicate_frames,
        stats.cursor_samples.len()
    );
    Ok(stats)
}

fn audio_sources() -> (String, String) {
    let sink = Command::new("pactl")
        .arg("get-default-sink")
        .output()
        .ok()
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "default".to_string());
    let mic = Command::new("pactl")
        .arg("get-default-source")
        .output()
        .ok()
        .map(|out| String::from_utf8_lossy(&out.stdout).trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "default".to_string());
    (format!("{sink}.monitor"), mic)
}
