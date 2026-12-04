#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

//! Integration tests on the small fixture clips in `assets/test-media/`.

use ezdit_media::{
    AudioDecodeOptions, FilmstripOptions, FramePixels, MediaEngine, MediaEngineOptions, MediaKind,
    MediaProvider, WaveformOptions,
};
use std::path::{Path, PathBuf};

fn fixture(name: &str) -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../assets/test-media")
        .join(name)
}

fn engine() -> MediaEngine {
    let mut engine = MediaEngine::new(MediaEngineOptions {
        max_frame_bytes: 32 * 1024 * 1024,
        max_frame_entries: 16,
        look_ahead_frames: 4,
    });
    let cache = std::env::temp_dir().join(format!("ezdit-media-cache-{}", std::process::id()));
    engine.set_cache_dir(Some(cache));
    engine
}

#[test]
fn probes_video_tracks_and_frame_rate() {
    let engine = engine();
    let (id, metadata) = engine.import(fixture("video.mp4")).unwrap();
    assert_eq!(metadata.kind, MediaKind::Video);
    assert!(metadata.has_video);
    assert!(metadata.has_audio);
    assert_eq!((metadata.width, metadata.height), (160, 90));
    let fps = metadata.fps.unwrap();
    assert!((fps - 10.0).abs() < 0.5, "fps was {fps}");
    assert!((metadata.duration - 1.0).abs() < 0.1);
    assert!(metadata.video_codec.is_some());
    assert!(metadata.audio_codec.is_some());
    assert_eq!(metadata.sample_rate, Some(48_000));

    let probe = engine.probe(&fixture("video.mp4")).unwrap();
    assert_eq!(probe.width, metadata.width);
    assert!(engine.asset_metadata(&id).is_some());
}

#[test]
fn decodes_exact_frames_and_reuses_the_cache() {
    let engine = engine();
    let (id, _) = engine.import(fixture("video.mp4")).unwrap();
    let lease = engine.get_frame(&id, 0.45).unwrap();
    assert!(lease.exact);
    assert_eq!(lease.size(), (160, 90));
    match lease.pixels.as_ref() {
        FramePixels::Nv12 { y, uv, .. } => {
            assert_eq!(y.len(), 160 * 90);
            assert_eq!(uv.len(), 160 * 90 / 2);
        }
        other => panic!("expected NV12, got {other:?}"),
    }
    assert_eq!(lease.color.range, ezdit_media::ColorRange::Limited);
    lease.release();

    let (frames, bytes) = engine.frame_stats();
    assert!(frames >= 1);
    assert!(bytes > 0);

    let cached = engine.get_frame(&id, 0.45).unwrap();
    assert!(cached.exact);
    cached.release();
}

#[test]
fn scrub_returns_a_keyframe_first() {
    let engine = engine();
    let (id, _) = engine.import(fixture("video.mp4")).unwrap();
    let keyframe = engine.scrub_frame(&id, 0.85).unwrap();
    assert!(keyframe.timestamp <= 0.86);
    assert_eq!(keyframe.size(), (160, 90));
    keyframe.release();

    let exact = engine.get_frame(&id, 0.85).unwrap();
    assert!(exact.exact);
    exact.release();
}

#[test]
fn prefetches_into_the_frame_cache() {
    let engine = engine();
    let (id, _) = engine.import(fixture("video.mp4")).unwrap();
    engine.prefetch(&id, 0.15, 3).unwrap();
    let (frames, _) = engine.frame_stats();
    assert!(frames >= 2, "cached {frames} frames");
}

#[test]
fn builds_filmstrips_and_writes_cache_files() {
    let engine = engine();
    let (id, _) = engine.import(fixture("video.mp4")).unwrap();
    let filmstrip = engine
        .filmstrip(
            &id,
            &FilmstripOptions {
                width: 40,
                height: 0,
                interval: 0.5,
                quality: 0.7,
            },
        )
        .unwrap();
    assert_eq!(filmstrip.width, 40);
    assert_eq!(filmstrip.height, 23);
    assert_eq!(filmstrip.frames.len(), 2);
    for frame in &filmstrip.frames {
        assert_eq!(
            frame.png.get(..8),
            Some(&[137, 80, 78, 71, 13, 10, 26, 10][..])
        );
        let path = frame.path.as_ref().unwrap();
        assert!(path.exists());
        let _ = std::fs::remove_file(path);
    }
}

#[test]
fn computes_waveform_peaks_and_decodes_audio() {
    let engine = engine();
    let (id, metadata) = engine.import(fixture("audio.wav")).unwrap();
    assert_eq!(metadata.kind, MediaKind::Audio);
    assert!(metadata.has_audio);

    let waveform = engine
        .waveform(
            &id,
            &WaveformOptions {
                buckets: Some(64),
                start: 0.1,
                end: 0.4,
            },
        )
        .unwrap();
    assert_eq!(waveform.buckets, 64);
    assert_eq!(waveform.peaks.len(), 128);
    assert!(waveform.duration > 0.0);

    let audio = engine
        .decode_audio(
            &id,
            &AudioDecodeOptions {
                start: Some(0.0),
                end: Some(0.25),
            },
        )
        .unwrap();
    assert_eq!(audio.sample_rate, 48_000);
    assert!(audio.channels >= 1);
    assert!((audio.duration() - 0.25).abs() < 0.02);
    assert!(audio.samples.iter().any(|sample| *sample != 0.0));
}

#[test]
fn probes_and_decodes_still_images() {
    for name in ["image.png", "image.jpg", "image.webp"] {
        let engine = engine();
        let (id, metadata) = engine.import(fixture(name)).unwrap();
        assert_eq!(metadata.kind, MediaKind::Image, "{name}");
        assert_eq!((metadata.width, metadata.height), (64, 48));
        let lease = engine.get_frame(&id, 5.0).unwrap();
        assert!(lease.exact);
        assert_eq!(lease.size(), (64, 48));
        match lease.pixels.as_ref() {
            FramePixels::Rgba8 { pixels, .. } => assert_eq!(pixels.len(), 64 * 48 * 4),
            other => panic!("expected RGBA, got {other:?}"),
        }
    }
}

#[test]
fn removing_an_asset_drops_its_frames() {
    let engine = engine();
    let (id, _) = engine.import(fixture("video.mp4")).unwrap();
    engine.get_frame(&id, 0.2).unwrap();
    engine.remove_asset(&id);
    assert!(engine.asset_metadata(&id).is_none());
    assert!(engine.get_frame(&id, 0.2).is_err());
    assert_eq!(engine.frame_stats().0, 0);
}
