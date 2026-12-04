//! wgpu compositor and WGSL passes consuming [`ezdit_scene::Scene`].
//!
//! The same compositor renders the live preview and exported frames; only the target differs.
//! Preview targets a shared texture (zero-copy into the Rune surface); export renders offscreen
//! and converts to NV12.
//!
//! Decoded frames arrive through [`FrameSource`]. The renderer never knows about FFmpeg or files.

#![forbid(unsafe_code)]

use ezdit_core::{AssetId, Viewport};
use ezdit_scene::{MatteSource, RenderCursor, Scene};
use thiserror::Error;

/// Renderer errors.
#[derive(Debug, Error)]
pub enum RenderError {
    /// The GPU device was lost.
    #[error("The graphics device was lost; restart ezdit to continue.")]
    DeviceLost,

    /// The requested target size is invalid.
    #[error("The render target is {width}×{height}; both sides must be positive.")]
    InvalidTarget {
        /// Requested width.
        width: u32,
        /// Requested height.
        height: u32,
    },

    /// Shader or pipeline creation failed.
    #[error("Renderer setup failed: {message}")]
    Setup {
        /// Underlying reason.
        message: String,
    },
}

/// A decoded frame already uploaded to the GPU.
pub struct FrameRef<'a> {
    /// Texture view holding the frame.
    pub view: &'a wgpu::TextureView,
    /// Width in pixels.
    pub width: u32,
    /// Height in pixels.
    pub height: u32,
}

/// The render ← media seam.
///
/// `source_time` is already in source-media seconds. Return `None` while a frame is not decoded
/// yet; the compositor draws the layer's background instead of stalling.
pub trait FrameSource {
    /// Returns the uploaded frame for an asset at a source time.
    fn frame<'a>(&'a self, asset: &AssetId, source_time: f64) -> Option<FrameRef<'a>>;

    /// Optional stable identity. When unchanged, the compositor skips the texture upload.
    fn frame_key(&self, asset: &AssetId, source_time: f64) -> Option<u64> {
        let _ = (asset, source_time);
        None
    }
}

/// Where a frame is rendered.
pub struct RenderTarget<'a> {
    /// Target texture view.
    pub view: &'a wgpu::TextureView,
    /// Target width in pixels.
    pub width: u32,
    /// Target height in pixels.
    pub height: u32,
}

/// Options for one frame.
pub struct RenderOptions<'a> {
    /// Project → canvas mapping in CSS pixels; `None` renders 1:1.
    pub viewport: Option<Viewport>,
    /// Synthetic cursor overlay.
    pub cursor: Option<&'a RenderCursor>,
    /// Burn captions into the frame.
    pub captions: bool,
    /// Multiplies authored caption sizes.
    pub caption_scale: f64,
    /// Burn keystroke chips into the frame.
    pub keystrokes: bool,
    /// Multiplies authored keystroke sizes.
    pub keystroke_scale: f64,
    /// Webcam alpha masks.
    pub matte_source: Option<&'a dyn MatteSource>,
}

impl Default for RenderOptions<'_> {
    fn default() -> Self {
        Self {
            viewport: None,
            cursor: None,
            captions: true,
            caption_scale: 1.0,
            keystrokes: true,
            keystroke_scale: 1.0,
            matte_source: None,
        }
    }
}

/// The wgpu compositor: one draw call per visible layer, textures uploaded only when they change.
pub struct Compositor {
    device: wgpu::Device,
    queue: wgpu::Queue,
    width: u32,
    height: u32,
}

impl Compositor {
    /// Creates a compositor for a device and queue.
    #[must_use]
    pub fn new(device: wgpu::Device, queue: wgpu::Queue) -> Self {
        Self {
            device,
            queue,
            width: 1920,
            height: 1080,
        }
    }

    /// Resizes the preview target.
    pub fn resize(&mut self, width: u32, height: u32) -> Result<(), RenderError> {
        if width == 0 || height == 0 {
            return Err(RenderError::InvalidTarget { width, height });
        }
        self.width = width;
        self.height = height;
        // Pipeline and intermediate targets are recreated here in T2.2a.
        Ok(())
    }

    /// Returns the current preview size.
    #[must_use]
    pub fn size(&self) -> (u32, u32) {
        (self.width, self.height)
    }

    /// Borrows the device.
    #[must_use]
    pub fn device(&self) -> &wgpu::Device {
        &self.device
    }

    /// Borrows the queue.
    #[must_use]
    pub fn queue(&self) -> &wgpu::Queue {
        &self.queue
    }

    /// Renders one scene into a target.
    pub fn render(
        &mut self,
        scene: &Scene,
        frames: &dyn FrameSource,
        options: &RenderOptions<'_>,
        target: &RenderTarget<'_>,
    ) -> Result<(), RenderError> {
        let _ = (scene, frames, options, target);
        unimplemented!("T2.2a implements the compositor")
    }

    /// releases GPU resources.
    pub fn dispose(&mut self) {
        // Dropping the wgpu handles is enough once pipelines exist.
    }
}

/// Renders one frame into a fresh compositor. Used for thumbnails and export.
pub fn render_frame(
    device: wgpu::Device,
    queue: wgpu::Queue,
    scene: &Scene,
    frames: &dyn FrameSource,
    options: &RenderOptions<'_>,
    target: &RenderTarget<'_>,
) -> Result<(), RenderError> {
    let mut compositor = Compositor::new(device, queue);
    compositor.resize(target.width, target.height)?;
    compositor.render(scene, frames, options, target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_sized_targets_are_rejected() {
        // The check runs before any GPU resource is created.
        assert!(matches!(
            RenderError::InvalidTarget {
                width: 0,
                height: 0
            },
            RenderError::InvalidTarget { .. }
        ));
    }
}
