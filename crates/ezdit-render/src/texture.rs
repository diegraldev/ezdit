//! GPU texture cache for decoded frames and webcam mattes.
//!
//! One RGBA texture per asset, uploaded only when the frame source reports a new identity. This
//! mirrors `src/engine/render/texture.ts`: scrubbing and 60 fps playback never re-upload an
//! unchanged frame, and the last good frame stays resident while the next one decodes.

use crate::yuv::{i420_to_rgba, nv12_to_rgba};
use crate::{FrameData, FrameRef, FrameSource};
use ezdit_core::{AssetId, ClipId};
use ezdit_scene::MatteFrame;
use std::collections::HashMap;

/// A cached frame texture ready to sample.
#[derive(Clone)]
pub struct TextureHandle {
    /// Texture view.
    pub view: wgpu::TextureView,
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// Monotonic identity of this view, used by bind-group caches.
    pub id: u64,
}

/// A cached webcam alpha mask ready to sample.
#[derive(Clone)]
pub struct MatteHandle {
    /// R8 texture view; the layer shader reads `.r`.
    pub view: wgpu::TextureView,
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
    /// Monotonic identity of this view, used by bind-group caches.
    pub id: u64,
}

struct Entry {
    handle: TextureHandle,
    identity: u64,
    /// Owned texture for CPU uploads; `None` for external views.
    texture: Option<wgpu::Texture>,
}

/// Per-asset frame texture cache.
pub(crate) struct TextureCache {
    entries: HashMap<AssetId, Entry>,
    /// Scratch buffer reused by YUV conversion so steady-state frames do not allocate twice.
    rgba_scratch: Vec<u8>,
    next_id: std::cell::Cell<u64>,
}

impl TextureCache {
    pub(crate) fn new() -> Self {
        Self {
            entries: HashMap::new(),
            rgba_scratch: Vec::new(),
            next_id: std::cell::Cell::new(1),
        }
    }

    fn allocate_id(&self) -> u64 {
        let id = self.next_id.get();
        self.next_id.set(self.next_id.get().wrapping_add(1));
        id
    }

    /// Uploads the current frame for an asset and returns its texture.
    ///
    /// Returns the previous texture when no frame is ready, and `None` when the asset has never
    /// produced a frame.
    pub(crate) fn ensure(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        frames: &dyn FrameSource,
        asset: &AssetId,
        source_time: f64,
    ) -> Option<TextureHandle> {
        let Some(frame) = frames.frame(asset, source_time) else {
            return self.entries.get(asset).map(|entry| entry.handle.clone());
        };
        let identity = frames
            .frame_key(asset, source_time)
            .unwrap_or_else(|| frame.identity());

        if let Some(entry) = self.entries.get(asset)
            && entry.identity == identity
            && entry.handle.width == frame.width
            && entry.handle.height == frame.height
        {
            return Some(entry.handle.clone());
        }

        if frame.width == 0 || frame.height == 0 {
            return self.entries.get(asset).map(|entry| entry.handle.clone());
        }

        if let FrameData::RgbaView(view) = frame.data {
            let id = self.allocate_id();
            let handle = TextureHandle {
                view: view.clone(),
                width: frame.width,
                height: frame.height,
                id,
            };
            self.entries.insert(
                asset.clone(),
                Entry {
                    handle: handle.clone(),
                    identity,
                    texture: None,
                },
            );
            return Some(handle);
        }

        // Take the scratch buffer out so the returned slice does not borrow `self` while the
        // entry map is updated. It is put back after the upload.
        let mut scratch = std::mem::take(&mut self.rgba_scratch);
        let pixels = rgba_bytes(&frame, &mut scratch);
        let Some(pixels) = pixels else {
            self.rgba_scratch = scratch;
            return self.entries.get(asset).map(|entry| entry.handle.clone());
        };

        if !self.entries.contains_key(asset) {
            let id = self.allocate_id();
            let (texture, view) = create_rgba_texture(device, frame.width, frame.height);
            self.entries.insert(
                asset.clone(),
                Entry {
                    handle: TextureHandle {
                        view,
                        width: frame.width,
                        height: frame.height,
                        id,
                    },
                    identity,
                    texture: Some(texture),
                },
            );
        }
        let new_id = self.allocate_id();
        let Some(entry) = self.entries.get_mut(asset) else {
            self.rgba_scratch = scratch;
            return None;
        };

        let size_matches = entry.handle.width == frame.width && entry.handle.height == frame.height;
        if !size_matches {
            let id = new_id;
            let (texture, view) = create_rgba_texture(device, frame.width, frame.height);
            entry.texture = Some(texture);
            entry.handle = TextureHandle {
                view,
                width: frame.width,
                height: frame.height,
                id,
            };
        }

        if let Some(texture) = entry.texture.as_ref() {
            queue.write_texture(
                wgpu::TexelCopyTextureInfo {
                    texture,
                    mip_level: 0,
                    origin: wgpu::Origin3d::ZERO,
                    aspect: wgpu::TextureAspect::All,
                },
                pixels,
                wgpu::TexelCopyBufferLayout {
                    offset: 0,
                    bytes_per_row: Some(frame.width * 4),
                    rows_per_image: Some(frame.height),
                },
                wgpu::Extent3d {
                    width: frame.width,
                    height: frame.height,
                    depth_or_array_layers: 1,
                },
            );
        }
        entry.identity = identity;
        let handle = entry.handle.clone();
        self.rgba_scratch = scratch;
        Some(handle)
    }

    /// Drops every cached texture.
    pub(crate) fn clear(&mut self) {
        self.entries.clear();
    }
}

/// Returns tightly packed RGBA8 for any non-view frame, converting planes on the way.
fn rgba_bytes<'a>(frame: &'a FrameRef<'a>, scratch: &'a mut Vec<u8>) -> Option<&'a [u8]> {
    let needed = frame.width as usize * frame.height as usize * 4;
    match frame.data {
        FrameData::RgbaView(_) => None,
        FrameData::Rgba(pixels) => (pixels.len() >= needed).then(|| &pixels[..needed]),
        FrameData::Nv12 { y, uv } => {
            *scratch = nv12_to_rgba(y, uv, frame.width, frame.height)?;
            (scratch.len() >= needed).then(|| &scratch[..needed])
        }
        FrameData::I420 { y, u, v } => {
            *scratch = i420_to_rgba(y, u, v, frame.width, frame.height)?;
            (scratch.len() >= needed).then(|| &scratch[..needed])
        }
    }
}

fn create_rgba_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ezdit-frame"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    (texture, view)
}

fn matte_identity(frame: &MatteFrame) -> u64 {
    use std::hash::{Hash, Hasher};

    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    frame.width.hash(&mut hasher);
    frame.height.hash(&mut hasher);
    frame.alpha.as_ptr().hash(&mut hasher);
    frame.alpha.len().hash(&mut hasher);
    hasher.finish()
}

struct MatteEntry {
    handle: MatteHandle,
    identity: u64,
    texture: wgpu::Texture,
}

/// Per-clip webcam alpha mask cache.
pub(crate) struct MatteCache {
    entries: HashMap<ClipId, MatteEntry>,
    next_id: std::cell::Cell<u64>,
}

impl MatteCache {
    pub(crate) fn new() -> Self {
        Self {
            entries: HashMap::new(),
            next_id: std::cell::Cell::new(1),
        }
    }

    fn allocate_id(&self) -> u64 {
        let id = self.next_id.get();
        self.next_id.set(self.next_id.get().wrapping_add(1));
        id
    }

    /// Uploads a mask when its pixels or size changed.
    pub(crate) fn ensure(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        clip: &ClipId,
        frame: &MatteFrame,
    ) -> Option<MatteHandle> {
        if frame.width == 0 || frame.height == 0 {
            return self.entries.get(clip).map(|entry| entry.handle.clone());
        }
        let needed = frame.width as usize * frame.height as usize;
        if frame.alpha.len() < needed {
            return self.entries.get(clip).map(|entry| entry.handle.clone());
        }
        let identity = matte_identity(frame);
        if let Some(entry) = self.entries.get(clip)
            && entry.identity == identity
            && entry.handle.width == frame.width
            && entry.handle.height == frame.height
        {
            return Some(entry.handle.clone());
        }

        if !self.entries.contains_key(clip) {
            let id = self.allocate_id();
            let (texture, view) = create_matte_texture(device, frame.width, frame.height);
            self.entries.insert(
                clip.clone(),
                MatteEntry {
                    handle: MatteHandle {
                        view,
                        width: frame.width,
                        height: frame.height,
                        id,
                    },
                    identity,
                    texture,
                },
            );
        }
        let new_id = self.allocate_id();
        let entry = self.entries.get_mut(clip)?;
        if entry.handle.width != frame.width || entry.handle.height != frame.height {
            let id = new_id;
            let (texture, view) = create_matte_texture(device, frame.width, frame.height);
            entry.texture = texture;
            entry.handle = MatteHandle {
                view,
                width: frame.width,
                height: frame.height,
                id,
            };
        }
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture: &entry.texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &frame.alpha[..needed],
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(frame.width),
                rows_per_image: Some(frame.height),
            },
            wgpu::Extent3d {
                width: frame.width,
                height: frame.height,
                depth_or_array_layers: 1,
            },
        );
        entry.identity = identity;
        Some(entry.handle.clone())
    }

    pub(crate) fn clear(&mut self) {
        self.entries.clear();
    }
}

fn create_matte_texture(
    device: &wgpu::Device,
    width: u32,
    height: u32,
) -> (wgpu::Texture, wgpu::TextureView) {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: Some("ezdit-matte"),
        size: wgpu::Extent3d {
            width,
            height,
            depth_or_array_layers: 1,
        },
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::R8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    let view = texture.create_view(&wgpu::TextureViewDescriptor::default());
    (texture, view)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::device::GpuContext;

    struct TestSource {
        pixels: Vec<u8>,
    }

    impl FrameSource for TestSource {
        fn frame<'a>(&'a self, _asset: &AssetId, _time: f64) -> Option<FrameRef<'a>> {
            Some(FrameRef::rgba(&self.pixels, 2, 2))
        }

        fn frame_key(&self, _asset: &AssetId, _time: f64) -> Option<u64> {
            Some(7)
        }
    }

    struct Missing;

    impl FrameSource for Missing {
        fn frame<'a>(&'a self, _asset: &AssetId, _time: f64) -> Option<FrameRef<'a>> {
            None
        }
    }

    #[test]
    fn the_cache_uploads_a_frame_and_keeps_it() {
        let context = GpuContext::new().expect("headless device");
        let asset = AssetId::from("clip");
        let source = TestSource {
            pixels: vec![255u8; 16],
        };
        let mut cache = TextureCache::new();
        let first = cache
            .ensure(&context.device, &context.queue, &source, &asset, 0.0)
            .expect("frame");
        assert_eq!((first.width, first.height), (2, 2));
        let second = cache
            .ensure(&context.device, &context.queue, &source, &asset, 0.1)
            .expect("frame");
        assert_eq!((second.width, second.height), (2, 2));
    }

    #[test]
    fn a_missing_frame_never_produces_a_texture() {
        let context = GpuContext::new().expect("headless device");
        let asset = AssetId::from("clip");
        let mut cache = TextureCache::new();
        assert!(
            cache
                .ensure(&context.device, &context.queue, &Missing, &asset, 0.0)
                .is_none()
        );
    }

    #[test]
    fn malformed_nv12_is_ignored() {
        struct Planes;
        impl FrameSource for Planes {
            fn frame<'a>(&'a self, _asset: &AssetId, _time: f64) -> Option<FrameRef<'a>> {
                Some(FrameRef::nv12(&[0; 2], &[0; 2], 4, 4))
            }
        }
        let context = GpuContext::new().expect("headless device");
        let mut cache = TextureCache::new();
        assert!(
            cache
                .ensure(
                    &context.device,
                    &context.queue,
                    &Planes,
                    &AssetId::from("clip"),
                    0.0
                )
                .is_none()
        );
    }
}
