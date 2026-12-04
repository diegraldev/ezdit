//! Headless proof for S1: Rune's real layout/renderer on a virtual clock, with no
//! display server — element queries, scripted pointer input, a11y tree and a PNG.

use rune::render::{Gpu, OFFSCREEN_FORMAT, Offscreen, Renderer, write_png};
use rune::{Env, Key, KeyEvent, Mods, Runtime};
use spike_s1_preview_rune::{for_test, view};

#[test]
fn tap_toggles_pause_and_space_resumes() {
    let mut rt = Runtime::new(for_test(), view, (640.0, 360.0), Env::new(true, 1.0));
    rt.frame(0.0);

    assert!(rt.presented("video").is_some(), "the preview is laid out");
    assert!(rt.find("toggle").is_some(), "the pause button exists");

    let (x, y) = rt.find("toggle").expect("toggle");
    rt.pointer_down(x, y);
    rt.pointer_up(x, y);
    rt.frame(1.0 / 60.0);
    assert!(rt.state.is_paused(), "a tap pauses playback");
    assert!(
        rt.accessibility_json().to_string().contains("Play"),
        "the button relabels itself for assistive tech"
    );

    rt.key(KeyEvent {
        key: Key::Text(" ".into()),
        mods: Mods::default(),
    });
    rt.frame(1.0 / 60.0);
    assert!(!rt.state.is_paused(), "Space resumes playback");
}

#[test]
fn layout_dump_and_png_render_are_green_headless() {
    let gpu = Gpu::headless();
    let (w, h) = (640u32, 360u32);
    let mut rt = Runtime::new(for_test(), view, (w as f32, h as f32), Env::new(true, 1.0));
    let mut renderer = Renderer::new(&gpu.device, OFFSCREEN_FORMAT);
    let target = Offscreen::new(&gpu.device, w, h);

    rt.frame(0.0);
    renderer.render_runtime_to_offscreen(&gpu.device, &gpu.queue, &target, &mut rt);
    let rgba = target.read(&gpu.device);
    assert_eq!(rgba.len(), (w * h * 4) as usize);

    // The synthetic NV12 frame must actually reach the window: some pixel is not black.
    let lit = rgba
        .as_chunks::<4>()
        .0
        .iter()
        .any(|p| p[0] > 8 || p[1] > 8 || p[2] > 8);
    assert!(lit, "the decoded surface is drawn, not just a black window");

    let path = std::env::temp_dir().join("ezdit-s1-headless.png");
    write_png(&path, w, h, &rgba).expect("png");
    let size = std::fs::metadata(&path).expect("png exists").len();
    assert!(size > 1024, "the snapshot is a real image ({size} bytes)");
    std::fs::remove_file(&path).ok();
}
