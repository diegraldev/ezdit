//! Steady-state allocation guard for the preview scene builder.
//!
//! The preview renders 60 frames a second, so building a scene must reuse its layer pool,
//! strings and scratch buffers instead of allocating. This integration test installs a counting
//! global allocator, warms the builder up, and then asserts that 300 consecutive frames allocate
//! exactly nothing.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::alloc::{GlobalAlloc, Layout, System};
use std::sync::atomic::{AtomicUsize, Ordering};

use ezdit_model::Project;
use ezdit_scene::{BuildSceneOptions, SceneBuilder};

struct CountingAllocator;

static ALLOCATIONS: AtomicUsize = AtomicUsize::new(0);

// SAFETY: every method forwards to `System` unchanged; the counter is a relaxed atomic bump.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
        unsafe { System.alloc(layout) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        unsafe { System.dealloc(ptr, layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, new_size: usize) -> *mut u8 {
        ALLOCATIONS.fetch_add(1, Ordering::Relaxed);
        unsafe { System.realloc(ptr, layout, new_size) }
    }
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

fn allocations() -> usize {
    ALLOCATIONS.load(Ordering::Relaxed)
}

/// A project with every scene path that allocates if it regresses: gradient background, keyed
/// camera, crop, mask, shadow, crossfade and motion blur.
fn project() -> Project {
    serde_json::from_str(
        r##"{
            "id": "perf-scene",
            "name": "Performance fixture",
            "canvas": { "width": 1920, "height": 1080, "fps": 60 },
            "background": {
                "type": "gradient",
                "from": "#1b1f2a",
                "to": "#07090d",
                "angle": 135,
                "padding": 0.08
            },
            "tracks": [
                {
                    "id": "video",
                    "kind": "video",
                    "name": "Screen",
                    "clips": [
                        {
                            "id": "screen",
                            "kind": "screen",
                            "start": 0.0,
                            "duration": 10.0,
                            "videoFadeIn": 0.4,
                            "videoFadeOut": 0.4,
                            "effects": { "motionBlur": 0.5, "cursor": true },
                            "transform": { "x": 420.0, "y": 110.0, "width": 1600.0, "height": 900.0, "scale": 1.0, "rotation": 0.0, "opacity": 1.0, "radius": 18.0 },
                            "keyframes": {
                                "scale": [{ "time": 0.0, "value": 1.0 }, { "time": 5.0, "value": 1.25 }]
                            },
                            "crop": { "x": 0.0, "y": 0.0, "width": 1.0, "height": 1.0 },
                            "shadow": { "opacity": 0.35, "blur": 40.0, "offsetY": 20.0 },
                            "mask": { "shape": "rounded", "radius": 16.0 }
                        },
                        {
                            "id": "webcam",
                            "kind": "webcam",
                            "start": 1.0,
                            "duration": 8.0,
                            "mediaId": "asset-webcam",
                            "crossfade": 0.6,
                            "transform": { "x": 120.0, "y": 700.0, "width": 480.0, "height": 270.0, "scale": 1.0, "rotation": 0.0, "opacity": 1.0, "radius": 24.0 }
                        }
                    ]
                }
            ]
        }"##,
    )
    .expect("the performance fixture is valid")
}

#[test]
fn building_three_hundred_frames_does_not_allocate() {
    let project = project();
    let options = BuildSceneOptions::default();
    let mut builder = SceneBuilder::new(project.canvas.width, project.canvas.height);

    // Fill the layer pool, layer strings and mask scratch before measuring.
    for frame in 0..60 {
        let scene = builder.build(&project, 2.0 + f64::from(frame) / 60.0, &options);
        assert_eq!(scene.active_layers().len(), 2);
    }

    let before = allocations();
    for frame in 0..300 {
        let scene = builder.build(&project, 2.0 + f64::from(frame) / 60.0, &options);
        std::hint::black_box(scene);
    }
    let allocated = allocations() - before;

    assert_eq!(
        allocated, 0,
        "the scene builder allocated {allocated} times over 300 steady-state frames"
    );
}
