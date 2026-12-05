//! Decoded-frame priming and the render ← media adapter for export.
//!
//! Ported from `src/engine/export/frames.ts`. The browser adapter had to await WebCodecs inside a
//! synchronous frame source; here [`crate::ExportMedia`] is already synchronous, so export primes
//! the exact frames the scene will sample and then lets the compositor read them.
//!
//! Requests come from the resolved [`Scene`] rather than from the project: preview and export then
//! sample exactly the same layers, including crossfades, backgrounds and camera framing.

use std::collections::HashMap;
use std::hash::{Hash, Hasher};

use ezdit_core::AssetId;
use ezdit_media::{FrameLease, FramePixels};
use ezdit_render::{FrameRef, FrameSource};
use ezdit_scene::Scene;

use crate::ExportMedia;

/// One decode a frame needs.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct FrameRequest {
    pub asset_id: AssetId,
    pub source_time: f64,
}

/// Stable request identity; source times are rounded to microseconds.
#[must_use]
pub fn frame_request_key(asset_id: &AssetId, source_time: f64) -> String {
    let time = if source_time.abs() < 1e-9 {
        0.0
    } else {
        source_time
    };
    #[allow(clippy::cast_possible_truncation)]
    let micros = (time * 1_000_000.0).round() as i64;
    format!("{}@{micros}", asset_id.as_str())
}

/// Collects every frame a scene will sample.
#[must_use]
pub fn collect_scene_requests(scene: &Scene) -> Vec<FrameRequest> {
    let mut seen = HashMap::new();
    if let Some(asset_id) = scene.background.asset_id.as_ref() {
        let key = frame_request_key(asset_id, scene.background.source_time);
        seen.insert(
            key,
            FrameRequest {
                asset_id: asset_id.clone(),
                source_time: scene.background.source_time,
            },
        );
    }
    for layer in scene.active_layers() {
        let key = frame_request_key(&layer.asset_id, layer.source_time);
        seen.insert(
            key,
            FrameRequest {
                asset_id: layer.asset_id.clone(),
                source_time: layer.source_time,
            },
        );
    }
    seen.into_values().collect()
}

/// What one priming pass requested and what it could not decode.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct PrimeReport {
    pub requests: usize,
    pub missing: usize,
}

/// A frame cache sized to the current output frame.
pub struct ExportFrameSource<'a> {
    media: &'a dyn ExportMedia,
    leases: Vec<(String, FrameLease)>,
    keys: Vec<String>,
    last_missing: Vec<String>,
}

impl<'a> ExportFrameSource<'a> {
    /// Creates a source backed by a media provider.
    #[must_use]
    pub fn new(media: &'a dyn ExportMedia) -> Self {
        Self {
            media,
            leases: Vec::new(),
            keys: Vec::new(),
            last_missing: Vec::new(),
        }
    }

    /// Decodes the frames the scene needs, reusing its lease and key vectors.
    pub fn prime(&mut self, scene: &Scene) -> PrimeReport {
        self.leases.clear();
        self.keys.clear();
        self.last_missing.clear();
        let mut report = PrimeReport::default();
        if let Some(asset_id) = scene.background.asset_id.as_ref() {
            self.prime_request(asset_id, scene.background.source_time, &mut report);
        }
        for layer in scene.active_layers() {
            self.prime_request(&layer.asset_id, layer.source_time, &mut report);
        }
        report
    }

    fn prime_request(&mut self, asset_id: &AssetId, source_time: f64, report: &mut PrimeReport) {
        let key = frame_request_key(asset_id, source_time);
        if self.keys.contains(&key) {
            return;
        }
        self.keys.push(key.clone());
        report.requests += 1;
        match self.media.frame_lease(asset_id, source_time) {
            Ok(lease) => self.leases.push((key, lease)),
            Err(error) => {
                report.missing += 1;
                let message = format!(
                    "Could not decode frames from \"{}\": {error}",
                    asset_id.as_str()
                );
                if !self.last_missing.contains(&message) {
                    self.last_missing.push(message);
                }
            }
        }
    }

    /// Warnings produced by the last [`Self::prime`] call.
    #[must_use]
    pub fn warnings(&self) -> &[String] {
        &self.last_missing
    }

    /// Drops every lease; the next frame re-decodes what it needs.
    pub fn clear(&mut self) {
        self.leases.clear();
    }

    fn lease(&self, asset: &AssetId, source_time: f64) -> Option<&FrameLease> {
        let key = frame_request_key(asset, source_time);
        self.leases
            .iter()
            .find(|(candidate, _)| *candidate == key)
            .map(|(_, lease)| lease)
    }
}

impl FrameSource for ExportFrameSource<'_> {
    fn frame<'a>(&'a self, asset: &AssetId, source_time: f64) -> Option<FrameRef<'a>> {
        let lease = self.lease(asset, source_time)?;
        let (width, height) = lease.size();
        match lease.pixels.as_ref() {
            FramePixels::Rgba8 { pixels, .. } => Some(FrameRef::rgba(pixels, width, height)),
            FramePixels::Nv12 { y, uv, .. } => Some(FrameRef::nv12(y, uv, width, height)),
        }
    }

    fn frame_key(&self, asset: &AssetId, source_time: f64) -> Option<u64> {
        let mut hasher = std::collections::hash_map::DefaultHasher::new();
        frame_request_key(asset, source_time).hash(&mut hasher);
        Some(hasher.finish())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_scene::{Camera, SceneBackground, SceneLayer};

    #[test]
    fn request_keys_round_to_microseconds() {
        let asset = AssetId::from("asset");
        assert_eq!(
            frame_request_key(&asset, 1.000_000_4),
            frame_request_key(&asset, 1.000_000_1)
        );
        assert_ne!(
            frame_request_key(&asset, 1.0),
            frame_request_key(&asset, 1.001)
        );
    }

    #[test]
    fn scene_requests_include_background_and_layers_once() {
        let asset = AssetId::from("same");
        let mut scene = Scene {
            width: 100,
            height: 100,
            time: 0.0,
            background: SceneBackground {
                asset_id: Some(asset.clone()),
                source_time: 2.0,
                ..SceneBackground::default()
            },
            layers: vec![
                SceneLayer {
                    asset_id: asset.clone(),
                    source_time: 2.0,
                    ..SceneLayer::default()
                },
                SceneLayer {
                    asset_id: asset.clone(),
                    source_time: 2.0,
                    ..SceneLayer::default()
                },
            ],
            layer_count: 2,
            blackout: 0.0,
            motion_blur: 0.0,
            cursor_enabled: false,
            camera: Camera::identity(),
            spotlight: Default::default(),
        };
        let requests = collect_scene_requests(&scene);
        assert_eq!(requests.len(), 1);
        scene.layer_count = 0;
        assert_eq!(collect_scene_requests(&scene).len(), 1);
    }
}
