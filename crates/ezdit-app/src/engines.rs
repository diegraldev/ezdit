//! Adapters between the shell and the engine crates.
//!
//! The media engine is the one implementation behind three seams: preview
//! frames ([`FrameSource`] via the preview renderer), realtime/offline audio
//! ([`ezdit_audio::AudioSource`]) and export ([`ezdit_export::ExportMedia`]).
//! These wrappers keep that wiring in one place so `app.rs` only moves
//! messages. Everything here is safe to call from worker threads: the engine
//! itself is `Send + Sync`, and the adapters only clone its `Arc`.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use ezdit_audio::{AudioError, AudioSource};
use ezdit_core::AssetId;
use ezdit_export::ExportMedia;
use ezdit_media::{
    AudioBuffer as MediaAudioBuffer, AudioDecodeOptions, FrameLease, FramePixels, MediaEngine,
    MediaProvider as MediaEngineProvider,
};

/// Decodes audio for playback, captions and export through the media engine.
pub struct EngineAudioSource {
    engine: Arc<MediaEngine>,
}

impl EngineAudioSource {
    /// Wraps a shared media engine.
    #[must_use]
    pub fn new(engine: Arc<MediaEngine>) -> Self {
        Self { engine }
    }
}

impl AudioSource for EngineAudioSource {
    fn decode(
        &self,
        asset: &AssetId,
        start: f64,
        end: f64,
    ) -> Result<ezdit_audio::AudioBuffer, AudioError> {
        let options = AudioDecodeOptions {
            start: Some(start.max(0.0)),
            end: Some(end.max(start.max(0.0))),
        };
        let buffer: MediaAudioBuffer =
            self.engine
                .decode_audio(asset, &options)
                .map_err(|error| AudioError::Decode {
                    message: error.to_string(),
                })?;
        Ok(ezdit_audio::AudioBuffer {
            sample_rate: buffer.sample_rate,
            channels: buffer.channels,
            samples: buffer.samples,
        })
    }
}

/// The export media seam over the media engine.
pub struct EngineExportMedia {
    engine: Arc<MediaEngine>,
}

impl EngineExportMedia {
    /// Wraps a shared media engine.
    #[must_use]
    pub fn new(engine: Arc<MediaEngine>) -> Self {
        Self { engine }
    }
}

impl ExportMedia for EngineExportMedia {
    fn frame_lease(
        &self,
        asset: &AssetId,
        source_time: f64,
    ) -> Result<FrameLease, ezdit_media::MediaError> {
        self.engine.frame_lease(asset, source_time)
    }

    fn decode_audio(
        &self,
        asset: &AssetId,
        options: &AudioDecodeOptions,
    ) -> Result<MediaAudioBuffer, ezdit_media::MediaError> {
        self.engine.decode_audio(asset, options)
    }

    fn prefetch(
        &self,
        asset: &AssetId,
        from: f64,
        frames: usize,
    ) -> Result<(), ezdit_media::MediaError> {
        self.engine.prefetch(asset, from, frames)
    }
}

/// Converts decoded pixels to tightly packed RGBA8 for the preview cache.
///
/// The compositor also accepts NV12 directly during export; preview keeps an
/// owned RGBA copy so [`ezdit_render::FrameSource::frame`] can hand out a
/// plain borrowed slice from the renderer's own cache.
#[must_use]
pub fn frame_pixels_to_rgba(lease: &FrameLease) -> Option<(u32, u32, Vec<u8>)> {
    match lease.pixels.to_rgba8(&lease.color) {
        FramePixels::Rgba8 {
            width,
            height,
            pixels,
        } => Some((width, height, pixels)),
        FramePixels::Nv12 { .. } => None,
    }
}

/// The per-user data folder (`$XDG_DATA_HOME/ezdit`, else
/// `~/.local/share/ezdit`, else a folder under the temp directory).
///
/// In unit tests each call site gets a unique temp folder so headless runs
/// never touch the developer's real library.
#[must_use]
pub fn app_data_dir() -> PathBuf {
    #[cfg(test)]
    {
        use std::sync::atomic::{AtomicU64, Ordering};
        static COUNTER: AtomicU64 = AtomicU64::new(1);
        let stamp = COUNTER.fetch_add(1, Ordering::Relaxed);
        return std::env::temp_dir().join(format!("ezdit-app-test-{}-{stamp}", std::process::id()));
    }
    #[allow(unreachable_code)]
    app_data_dir_real()
}

#[cfg(not(test))]
fn app_data_dir_real() -> PathBuf {
    if let Some(value) = std::env::var_os("EZDIT_APP_DATA_DIR") {
        let path = PathBuf::from(value);
        if !path.as_os_str().is_empty() {
            return path;
        }
    }
    if let Some(value) = std::env::var_os("XDG_DATA_HOME") {
        let path = PathBuf::from(value);
        if path.is_absolute() {
            return path.join("ezdit");
        }
    }
    if let Some(home) = std::env::var_os("HOME") {
        let path = PathBuf::from(home);
        if !path.as_os_str().is_empty() {
            return path.join(".local/share/ezdit");
        }
    }
    std::env::temp_dir().join("ezdit")
}

#[cfg(test)]
fn app_data_dir_real() -> PathBuf {
    std::env::temp_dir().join("ezdit")
}

/// The folder holding one bundle per project.
#[must_use]
pub fn projects_root(app_data: &Path) -> PathBuf {
    app_data.join("projects")
}

/// A filesystem-safe bundle folder name for a project.
#[must_use]
pub fn bundle_folder_name(project: &ezdit_model::Project) -> String {
    let safe: String = project
        .name
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, ' ' | '-' | '_' | '.') {
                ch
            } else {
                '-'
            }
        })
        .collect();
    let stem = safe.trim().trim_matches('.');
    let stem = if stem.is_empty() {
        "Untitled project"
    } else {
        stem
    };
    format!("{stem}.ezdit")
}

/// The default bundle path for a project that has not been filed yet.
#[must_use]
pub fn default_bundle_path(app_data: &Path, project: &ezdit_model::Project) -> PathBuf {
    projects_root(app_data).join(bundle_folder_name(project))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nv12_limited_black_maps_to_black() {
        let lease = FrameLease {
            asset_id: AssetId::from("black"),
            timestamp: 0.0,
            duration: 0.1,
            exact: true,
            pixels: Arc::new(FramePixels::Nv12 {
                width: 2,
                height: 2,
                y: vec![16; 4],
                uv: vec![128; 2],
            }),
            color: ezdit_media::ColorInfo::default(),
        };
        let (w, h, rgba) = frame_pixels_to_rgba(&lease).expect("frame");
        assert_eq!((w, h), (2, 2));
        assert!(rgba.chunks(4).all(|px| px == [0, 0, 0, 255]), "{rgba:?}");
    }

    #[test]
    fn audio_source_reports_missing_assets() {
        let source = EngineAudioSource::new(Arc::new(MediaEngine::new(Default::default())));
        let error = source
            .decode(&AssetId::from("nope"), 0.0, 1.0)
            .expect_err("missing asset");
        assert!(error.to_string().contains("no longer"), "{error}");
    }
}
