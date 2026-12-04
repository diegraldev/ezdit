//! S1 spike: a Rune window whose preview is a `wgpu` surface fed by FFmpeg-decoded
//! NV12 frames, plus a floating HUD window and Rune's headless harness.
//!
//! This crate is throwaway: it validates the integration and records the idioms in
//! `crates/ezdit-app/RUNE_API.md`. It is not part of the release workspace.

#![forbid(unsafe_code)]

use std::sync::Arc;
use std::time::{Duration, Instant};

use rune::tok::type_;
use rune::{
    AppSpec, Color, Cx, El, Key, KeyEvent, NativeSurface, SurfaceFit, Tx, WindowOptions,
    WindowSpec, col, el, row, text,
};

pub mod media;

pub use media::{Probe, Shared};

const WIDTH: f32 = 1280.0;
const HEIGHT: f32 = 720.0;

/// One window's state. The main window owns the surface; the HUD window shares metrics.
pub struct State {
    surface: NativeSurface,
    shared: Arc<Shared>,
    probe: Option<Probe>,
    /// This state is the floating HUD, not the preview.
    pub hud: bool,
    stats: String,
    paused: bool,
    last_frames: u64,
    last_clock: f64,
    shown_fps: f32,
    run_started: Instant,
    exit_after: Option<f64>,
    exit_requested: bool,
    error: Option<String>,
}

/// Parsed spike flags. Rune's headless flags stay in `rune::extra_args()`.
#[derive(Default, Clone)]
pub struct Options {
    pub media: Option<std::path::PathBuf>,
    pub hud: bool,
    pub exit_after: Option<f64>,
}

pub fn options() -> Options {
    let args = rune::extra_args();
    let exit_after = args
        .iter()
        .position(|a| a == "--exit-after")
        .and_then(|i| args.get(i + 1))
        .and_then(|v| v.parse().ok())
        .or_else(|| {
            args.iter()
                .find_map(|a| a.strip_prefix("--exit-after="))
                .and_then(|v| v.parse().ok())
        });
    Options {
        media: media::media_arg(args),
        hud: args.iter().any(|a| a == "--hud"),
        exit_after,
    }
}

impl State {
    fn new(hud: bool) -> State {
        let opts = options();
        let surface = NativeSurface::new();
        let shared = Arc::new(Shared::default());
        let mut error = None;
        if !hud {
            match &opts.media {
                Some(path) => {
                    if let Err(e) = media::ensure_media(path) {
                        error = Some(format!("{e:#}"));
                        media::push_synthetic(&surface, 0);
                    } else if rune::is_headless() {
                        // Deterministic snapshot: decode one frame now, no wall-clock thread.
                        match media::first_frame(path, &surface) {
                            Ok(probe) => {
                                shared.set_probe(probe);
                            }
                            Err(e) => error = Some(format!("{e:#}")),
                        }
                    } else {
                        media::spawn(path.clone(), surface.clone(), shared.clone());
                    }
                }
                None => media::push_synthetic(&surface, 0),
            }
        }
        let probe = shared.probe();
        State {
            surface,
            shared,
            probe,
            hud,
            stats: "waiting for the first frame…".to_string(),
            paused: false,
            last_frames: 0,
            last_clock: 0.0,
            shown_fps: 0.0,
            run_started: Instant::now(),
            exit_after: opts.exit_after,
            exit_requested: false,
            error,
        }
    }

    fn refresh(&mut self, clock: f64) -> bool {
        let probe = self.shared.probe();
        let (frames, shown, avg, _max) = self.shared.stats();
        let dt = clock - self.last_clock;
        if dt > 0.25 && frames > self.last_frames {
            self.shown_fps = ((frames - self.last_frames) as f32 / dt as f32 * 10.0).round() / 10.0;
            self.last_frames = frames;
            self.last_clock = clock;
        }
        let paused = self.shared.is_paused();
        let error = self.shared.error();
        let stats = match (&probe, &error) {
            (_, Some(e)) => format!("decode failed: {e}"),
            (Some(p), None) => format!(
                "{} · {:.1} fps shown · decode {avg:.2} ms · {shown:.2} s · frame {frames}",
                p.summary(),
                self.shown_fps
            ),
            (None, None) if self.shared.frames_total() == 0 => {
                "no media · pass --media <file>".to_string()
            }
            (None, None) => format!(
                "synthetic 1280x720 · {:.1} fps shown · frame {frames}",
                self.shown_fps
            ),
        };
        let changed =
            stats != self.stats || paused != self.paused || probe.is_some() != self.probe.is_some();
        self.stats = stats;
        self.paused = paused;
        self.probe = probe;
        changed
    }
}

impl Shared {
    fn frames_total(&self) -> u64 {
        self.stats().0
    }
}

/// A deterministic state for headless tests (no media file, synthetic first frame).
pub fn for_test() -> State {
    State::new(false)
}

impl State {
    /// Whether playback is paused, as the UI shows it.
    pub fn is_paused(&self) -> bool {
        self.paused
    }
}

fn toggle(s: &mut State) {
    if s.hud {
        return;
    }
    s.paused = s.shared.toggle_pause();
}

fn seek(s: &mut State, delta: f64) {
    if let Some(probe) = &s.probe {
        let target = (s.shared.stats().1 + delta).clamp(0.0, probe.duration.max(0.0));
        s.shared.seek(target);
    }
}

pub fn on_key(s: &mut State, event: &KeyEvent, _: &mut Tx) -> bool {
    match &event.key {
        Key::Text(t) if t == " " => toggle(s),
        Key::Left => seek(s, -1.0),
        Key::Right => seek(s, 1.0),
        _ => return false,
    }
    true
}

fn accent() -> Color {
    Color {
        r: 0.16,
        g: 0.48,
        b: 1.0,
        a: 1.0,
    }
}

fn pill(s: &State, compact: bool) -> El {
    let stats = text(s.stats.clone())
        .key("stats")
        .font(type_::BODY)
        .color(Color::WHITE);
    let dot = el()
        .key("dot")
        .size(8.0, 8.0)
        .radius(4.0)
        .fill(if s.error.is_some() {
            Color {
                r: 1.0,
                g: 0.32,
                b: 0.28,
                a: 1.0,
            }
        } else if s.paused {
            Color {
                r: 1.0,
                g: 0.72,
                b: 0.2,
                a: 1.0,
            }
        } else {
            accent()
        });
    row()
        .key("hud-pill")
        .items_center()
        .gap(10.0)
        .padding(if compact { 6.0 } else { 10.0 })
        .radius(10.0)
        .fill(Color {
            r: 0.03,
            g: 0.04,
            b: 0.06,
            a: 0.86,
        })
        .child(dot)
        .child(stats)
}

pub fn view(s: &State, _: &mut Cx<State>) -> El {
    if s.hud {
        return col()
            .key("hud")
            .w_full()
            .h_full()
            .padding(8.0)
            .center()
            .child(pill(s, true));
    }
    let play = el()
        .key("toggle")
        .role("button")
        .label(if s.paused { "Play" } else { "Pause" })
        .focusable(true)
        .px(14.0)
        .py(8.0)
        .radius(10.0)
        .fill(accent())
        .on_press(toggle)
        .child(
            text(if s.paused { "Play" } else { "Pause" })
                .font(type_::LABEL)
                .color(Color::WHITE),
        );
    el().key("stage")
        .w_full()
        .h_full()
        .fill(Color {
            r: 0.0,
            g: 0.0,
            b: 0.0,
            a: 1.0,
        })
        .child(
            el().key("video")
                .w_full()
                .h_full()
                .native_surface(&s.surface, SurfaceFit::Fit)
                .on_press(toggle),
        )
        .child(pill(s, false).absolute(16.0, 16.0))
        .child(el().absolute(16.0, 72.0).child(play))
}

/// The preview window spec. `run_windows` builds it so a HUD can be added beside it.
fn setup(s: &mut State, wake: rune::Waker) {
    if !s.hud {
        // Without this the surface never tells Rune a new frame arrived.
        s.surface.set_waker(wake);
    }
}

pub fn main_spec() -> AppSpec<State> {
    AppSpec {
        setup: Some(setup),
        poll: Some(poll),
        on_key: Some(on_key),
        ..AppSpec::new(
            "ezdit preview spike",
            (WIDTH, HEIGHT),
            || State::new(false),
            view,
        )
    }
}

fn hud_spec() -> AppSpec<State> {
    AppSpec {
        poll: Some(poll),
        ..AppSpec::new("ezdit HUD spike", (420.0, 64.0), || State::new(true), view)
    }
}

pub fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool {
    let changed = s.refresh(clock);
    // The HUD is quiet between decode frames, so ask for a periodic wake.
    if s.hud {
        tx.wake_after(Duration::from_millis(250));
    }
    if let Some(limit) = s.exit_after
        && !s.hud
        && !s.exit_requested
        && s.run_started.elapsed().as_secs_f64() >= limit
    {
        s.exit_requested = true;
        let probe = s.shared.probe();
        let (frames, _shown, avg, max) = s.shared.stats();
        println!(
            "live: {} frames in {:.1} s · decode avg {avg:.2} ms · max {max:.2} ms · {}",
            frames,
            s.run_started.elapsed().as_secs_f64(),
            probe
                .map(|p| p.summary())
                .unwrap_or_else(|| "synthetic".into())
        );
        std::process::exit(0);
    }
    changed
}

pub fn window_options(display: Option<&rune::Display>) -> WindowOptions {
    let mut options = WindowOptions {
        borderless: true,
        always_on_top: true,
        transparent: true,
        resizable: false,
        visible: true,
        ..Default::default()
    };
    if let Some(display) = display {
        let ((x, y), (w, _h)) = display.work_area();
        options.position = Some((x + w as i32 - 436, y + 16));
        options.physical_size = Some((420, 64));
    }
    options
}

/// Builds both windows. Used by `main` with `rune::run_windows`.
pub fn windows(displays: &[rune::Display], hud: bool) -> Vec<WindowSpec<State>> {
    let mut windows = vec![WindowSpec::new("main", main_spec())];
    if hud {
        windows.push(
            WindowSpec::new("hud", hud_spec())
                .state(State::new(true))
                .options(window_options(displays.first()))
                .on_created(|window| {
                    tracing::info!(
                        native = ?window.window_number(),
                        "floating HUD window created"
                    );
                }),
        );
    }
    windows
}
