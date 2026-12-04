# Rune API idioms — pinned rev `c48ab3926e9bd93f8ed19b64aca6011b57124dd2`

Everything below is verified by `spikes/s1-preview-rune` at that exact rev. Rune is pre-release:
these idioms are the contract for Phase 3 agents, so **no one needs to read Rune's source**.
If a compiler error points into `~/.cargo/git/checkouts/rune-*`, read only that file and note it here.

## Dependency pin

`Cargo.toml` (workspace root already has this): `rune = { git = "…/anomalyco/rune", rev = "<rev>" }`
plus the whole `[patch.crates-io]` list copied from Rune's root `Cargo.toml` at the same rev
(`winit`, `sctk-adwaita`, `parley_engine`, `wgpu-hal`, `naga`, `accesskit_*`). Never mix revs.
`wgpu` is re-exported by Rune (`rune::render`, `rune::compose`); use its version.

## App, state, view

```rust
use rune::{AppSpec, Cx, El, Tx, Key, KeyEvent, Waker, col, row, el, text, tok::type_};

struct State { on: bool }

fn init() -> State { State { on: false } }
fn view(s: &State, _cx: &mut Cx<State>) -> El { /* build a new tree every commit */ }
fn setup(s: &mut State, wake: Waker) { /* once, after frame 1; hand `wake` to producers */ }
fn poll(s: &mut State, clock: f64, tx: &mut Tx) -> bool { /* true only when visible state changed */ }
fn on_key(s: &mut State, e: &KeyEvent, _tx: &mut Tx) -> bool { /* true = consumed */ }

rune::run(AppSpec {
    setup: Some(setup), poll: Some(poll), on_key: Some(on_key),
    scenes: &[("on", |s| s.on = true)],           // enable headless --scene on
    ..AppSpec::new("Title", (1280.0, 720.0), init, view)   // size in points
});
```

`view` is a pure function of `&S`. Mutate state inside handlers (`.on_press(|s: &mut S| …)`), never in
`view`. Handlers queue between frames, then `view` re-runs and spring tracks retarget.
`Tx` can wake later (`tx.wake_after(Duration)`), snap animations (`tx.instant()`), open popovers, etc.

Multiple windows: `rune::run_windows(|displays: Vec<Display>| -> Vec<WindowSpec<S>> { … })`.
Each window owns its `S` and tree; share services with `Arc`. Choose headless window with `--window KEY`.

```rust
WindowSpec::new("hud", hud_spec()).state(hud_state)
    .options(WindowOptions { borderless: true, always_on_top: true, transparent: true,
        resizable: false, position: Some((x, y)), physical_size: Some((420, 64)),
        ..Default::default() })
    .on_created(|w| { /* native handle: w.window_number(), w.set_click_through(..) */ });
```

`Display::work_area()` gives `((x, y), (w, h))` in physical desktop pixels. On Wayland the
compositor ignores `position` (see findings); on X11 it is honoured.

## Element tree and layout (Taffy 0.15)

- Constructors: `col()`, `row()`, `el()`, `text("…")`; all default `display:flex`, `position:relative`,
  `flex-shrink:0`, `box-sizing:border-box`.
- Size: `.w(…) .h(…) .w_full() .h_full() .size(w,h) .grow(1.0) .min_h(0.0) .margin(..) .padding(..)`.
- Position: `.absolute(x, y)` (top-left offset), `.pin(Some(l), Some(t), None, None)`,
  `.items_center() .justify_center() .center() .gap(8.0)`.
- Paint: `.fill(Color) .radius(8.0) .border(1.0, Color) .shadow(..) .clip_rounded(r) .opacity(f32)`.
  `Color { r,g,b,a }` is f32 sRGB; `.alpha(a)` returns a copy.
- Text: `text(s).font(type_::TITLE|BODY|LABEL).color(t.text).truncate()`; theme via `tok::theme(true)`.
- **Identity**: `.key("stable-id")` keeps focus/springs/state across commits. Namespace keys
  (`"preview/knob"`); a key is also the automation id used by `--tree` and scripts.
- Scrolling needs a bounded ancestor: root `.h_full()`, every intermediate `col()` `.min_h(0.0)`,
  then `.scroll(..)` on the viewport.
- `.on_press(|s| …) .on_drag(|s, &mut Drag, tx| …) .on_key(..) .on_key_preview(..) .focusable(true)
  .role("button") .label("Pause").checked(bool)` — labels are required for icon-only controls.

## Animation

- `Spring::new(duration_secs, bounce)` (bounce −1..1); `.motion(spring)` on `El`, or
  `.transition_motion(..) .frame_motion(..) .press_motion(..)`. Presets in `tok::motion` (`SNAPPY`).
- Springs animate each edge independently; colours interpolate in OKLab. Nothing animates on frame 1.
- High-frequency values (`Live<f32>`, `Live<[f32;2]>`, `LiveText`) bind with `.live_offset(..)`,
  `.live_opacity(..)`, `.live_scale(..)`, `.live_text(..)` and never re-run `view`.

## Images, video surfaces, custom GPU

Zero-copy video/decoded frames — the path ezdit preview uses:

```rust
use rune::{NativeSurface, SurfaceFit};
use rune::native_surface::{ByteFrame, ColorInfo, Format, Matrix, Transfer, synthetic};

let surface = NativeSurface::new();
surface.push_bytes(ByteFrame {                  // NV12: plane0 = Y (w*h), plane1 = CbCr (w*h/2)
    width, height, format: Format::Nv12Video,
    color: ColorInfo { matrix: Matrix::Bt709, transfer: Transfer::Bt709 },
    planes: [y_plane, uv_plane],                // packed, no stride padding
}, frame_id)?;
// in view: el().key("preview").w_full().h_full().native_surface(&surface, SurfaceFit::Fit);

// REQUIRED or Rune never redraws on a new frame:
fn setup(s: &mut State, wake: Waker) { s.surface.set_waker(wake); }
```

`NativeSurface` also accepts macOS `PixelBuffer` (`push`), Windows D3D shared textures
(`push_shared`) and Linux dmabufs (`push`); `native_surface::synthetic(w,h,phase)` is deterministic.
`El::video(&player, SurfaceFit)` plays through `rune-media::Player` when decoding is not ours.

Custom wgpu pass: `App::new(spec).compositor(MyCompositor)` with
`impl Compositor<S> for MyCompositor { fn render(&mut self, f: &mut rune::compose::Frame<'_, S>) }`.
Inside `Frame`: `f.device`, `f.queue`, `f.encoder`, `f.target`, `f.size`, `f.dt`, `f.rt`, `f.ui`,
`f.device_key()`, `f.gpu_handle()`, `f.rt.clear_color()`. Draw at an `El::effect(MARK)` slot with
`f.ui.draw_with(f.encoder, f.target, clear, &mut |pass, site| { if site.mark == MARK { … } })`.
Implement `features()` (wgpu features you need), `release_gpu()`, and `animating()` (false at rest).
For an app-owned offscreen test: `Gpu::try_with_features(..)`, `Renderer::new`, `Offscreen::new`.

## Events and headless testing

Headless CLI (debug builds always; release needs Rune feature `tooling`):

```sh
binary --snap out.png [--at 0.4] [--size 1280x720] [--scale 2] [--settle]
binary --tree tree.json [--settle]        # elements, layout/drawn rects, styles, a11y
binary --script s.json --frames 60 --every 6 --strip strip.png [--window KEY]
binary --trace run.jsonl                   # frame-by-frame motion trace
```

Script JSON: `{"events":[{"t":0.10,"type":"tap","key":"toggle","hold":0.03}]}` — `t` is virtual
seconds, `key` is an element key (`at: [x, y]` also works). Types: `tap`/`click`, `drag`, `key`/
`key-up`, `wheel`, `scroll`. `--frames` sets virtual frames.

Rust tests (no display, deterministic clock, real layout/renderer):

```rust
let mut rt = Runtime::new(state, view, (640.0, 360.0), Env::new(true, 1.0));
rt.frame(0.0);
assert!(rt.presented("preview").is_some());      // [x,y,w,h], opacity
let (x, y) = rt.find("toggle").unwrap();
rt.pointer_down(x, y); rt.pointer_up(x, y); rt.frame(1.0 / 60.0);
rt.key(KeyEvent { key: Key::Text(" ".into()), mods: Mods::default() });
let a11y = rt.accessibility_json();               // role/label/checked tree
```

PNG in a test: `let gpu = Gpu::headless(); let mut r = Renderer::new(&gpu.device, OFFSCREEN_FORMAT);
let target = Offscreen::new(&gpu.device, w, h); rt.frame(0.0);
r.render_runtime_to_offscreen(&gpu.device, &gpu.queue, &target, &mut rt);
let rgba = target.read(&gpu.device); write_png(&path, w, h, &rgba)?;`

## Gotchas found by S1

- A `NativeSurface` without `set_waker` never triggers a redraw; frames are silently dropped.
- `poll` is the only place to read shared metrics; keep it allocation-light and return `true`
  only when the displayed string changed, or the window animates forever.
- `std::process::exit` skips Rune's end-of-run frame stats; use a `WindowHandle::close()` or the
  CLI when those numbers matter.
- On Wayland a borderless `always_on_top` window opens but its position is compositor-controlled;
  a true click-through HUD needs `App::overlay` (`wlr-layer-shell` on wlroots only).
