//! Localised redaction blur, ported from `blurPass.ts`.
//!
//! One block captures only its AABB into a small fixed scratch target, runs one horizontal and one
//! vertical 9-tap Gaussian, then composites the result through the rounded, feathered mask. No
//! full-resolution passes and no per-frame allocations.

use crate::RenderError;
use crate::targets::OffscreenTarget;
use ezdit_scene::{BlurBounds, BlurSample, MAX_BLUR_BLOCKS, write_blur_bounds};
use wgpu::util::DeviceExt;

/// Fixed scratch texture size; only the active sub-rect is ever rendered.
pub const TARGET_SIZE: u32 = 512;
/// Blur sigma, as a fraction of the block's short side, at full strength.
const MAX_SIGMA_FRACTION: f64 = 0.18;

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct CaptureUniform {
    uv_rect: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct BlurUniform {
    step: [f32; 4],
    scale: [f32; 4],
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct CompositeUniform {
    aabb: [f32; 4],
    scale: [f32; 4],
    block: [f32; 4],
    block2: [f32; 4],
    resolution: [f32; 4],
}

/// Resolved geometry for one redaction block in device pixels.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct BlurDraw {
    /// Capture AABB.
    pub bounds: BlurBounds,
    /// AABB intersected with the output.
    pub clip: BlurBounds,
    /// Block centre.
    pub center_x: f64,
    /// Block centre.
    pub center_y: f64,
    /// Half width.
    pub half_width: f64,
    /// Half height.
    pub half_height: f64,
    /// Rotation in radians.
    pub rotation: f64,
    /// Feather in device pixels.
    pub feather: f64,
    /// Corner radius in device pixels.
    pub radius: f64,
    /// Strength 0..1.
    pub strength: f64,
    /// Fade opacity 0..1.
    pub opacity: f64,
    /// Capture target width.
    pub target_width: f64,
    /// Capture target height.
    pub target_height: f64,
    /// Horizontal blur step in scratch UV.
    pub step_x: f64,
    /// Vertical blur step in scratch UV.
    pub step_y: f64,
    /// Active sub-rect scale.
    pub uv_scale: [f64; 2],
    /// Last valid texel centre.
    pub uv_max: [f64; 2],
}

impl BlurDraw {
    /// Resolves one scene blur sample into device-pixel geometry.
    ///
    /// Returns `false` when the block is not visible or has no area after clipping.
    pub fn write(
        &mut self,
        sample: &BlurSample,
        offset_x: f64,
        offset_y: f64,
        scale: f64,
        width: u32,
        height: u32,
    ) -> bool {
        *self = Self::default();
        if width < 2 || height < 2 {
            return false;
        }
        let half_width = sample.half_width * scale;
        let half_height = sample.half_height * scale;
        let feather = sample.feather * scale;
        let radius = sample.radius * scale;
        if half_width < 1.0 || half_height < 1.0 {
            return false;
        }
        let center_x = offset_x + sample.center_x * scale;
        let center_y = offset_y + sample.center_y * scale;

        let mut bounds = BlurBounds::default();
        write_blur_bounds(
            &mut bounds,
            center_x,
            center_y,
            half_width,
            half_height,
            sample.rotation,
            feather + 2.0,
        );
        if bounds.width < 1.0 || bounds.height < 1.0 {
            return false;
        }
        let clip = BlurBounds {
            x: bounds.x.max(0.0),
            y: bounds.y.max(0.0),
            width: f64::from(width).min(bounds.x + bounds.width) - bounds.x.max(0.0),
            height: f64::from(height).min(bounds.y + bounds.height) - bounds.y.max(0.0),
        };
        if clip.width < 2.0 || clip.height < 2.0 {
            return false;
        }

        let short_side = half_width.min(half_height) * 2.0;
        let sigma = (sample.strength * short_side * MAX_SIGMA_FRACTION).max(0.6);
        let downscale = (sigma / 2.5).max(1.0);
        let target_width = (bounds.width / downscale)
            .ceil()
            .clamp(8.0, f64::from(TARGET_SIZE));
        let target_height = (bounds.height / downscale)
            .ceil()
            .clamp(8.0, f64::from(TARGET_SIZE));
        let uv_scale = [
            target_width / f64::from(TARGET_SIZE),
            target_height / f64::from(TARGET_SIZE),
        ];
        let uv_max = [
            (target_width - 0.5) / f64::from(TARGET_SIZE),
            (target_height - 0.5) / f64::from(TARGET_SIZE),
        ];
        let scale_x = bounds.width / target_width;
        let scale_y = bounds.height / target_height;
        let step_x =
            (target_width / 6.0).min((sigma / scale_x / 2.0).max(0.5)) / f64::from(TARGET_SIZE);
        let step_y =
            (target_height / 6.0).min((sigma / scale_y / 2.0).max(0.5)) / f64::from(TARGET_SIZE);

        *self = Self {
            bounds,
            clip,
            center_x,
            center_y,
            half_width,
            half_height,
            rotation: sample.rotation,
            feather,
            radius: radius.min(half_width.min(half_height)),
            strength: sample.strength,
            opacity: sample.opacity,
            target_width,
            target_height,
            step_x,
            step_y,
            uv_scale,
            uv_max,
        };
        true
    }
}

fn build_pipeline(
    device: &wgpu::Device,
    label: &str,
    source: &str,
    bind_group_layout: &wgpu::BindGroupLayout,
) -> wgpu::RenderPipeline {
    let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
        label: Some(label),
        source: wgpu::ShaderSource::Wgsl(source.into()),
    });
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(bind_group_layout)],
        immediate_size: 0,
    });
    device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
        label: Some(label),
        layout: Some(&pipeline_layout),
        vertex: wgpu::VertexState {
            module: &module,
            entry_point: Some("vs_main"),
            compilation_options: Default::default(),
            buffers: &[],
        },
        primitive: wgpu::PrimitiveState {
            topology: wgpu::PrimitiveTopology::TriangleStrip,
            ..Default::default()
        },
        depth_stencil: None,
        multisample: wgpu::MultisampleState::default(),
        fragment: Some(wgpu::FragmentState {
            module: &module,
            entry_point: Some("fs_main"),
            compilation_options: Default::default(),
            targets: &[Some(wgpu::ColorTargetState {
                format: wgpu::TextureFormat::Rgba8Unorm,
                blend: Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING),
                write_mask: wgpu::ColorWrites::ALL,
            })],
        }),
        multiview_mask: None,
        cache: None,
    })
}

/// The blur pipelines, two fixed scratch targets and their bind groups.
pub(crate) struct BlurPass {
    capture_pipeline: wgpu::RenderPipeline,
    blur_pipeline: wgpu::RenderPipeline,
    composite_pipeline: wgpu::RenderPipeline,
    capture_layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    capture_uniform: wgpu::Buffer,
    blur_uniform_h: wgpu::Buffer,
    blur_uniform_v: wgpu::Buffer,
    composite_uniform: wgpu::Buffer,
    scratch_a: OffscreenTarget,
    scratch_b: OffscreenTarget,
    blur_group_h: wgpu::BindGroup,
    blur_group_v: wgpu::BindGroup,
    composite_group: wgpu::BindGroup,
    capture_cached: Option<(usize, wgpu::BindGroup)>,
    draw: BlurDraw,
}

impl BlurPass {
    pub(crate) fn new(device: &wgpu::Device) -> Result<Self, RenderError> {
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("ezdit-blur-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let capture_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ezdit-blur-capture-layout"),
            entries: &[
                crate::background::uniform_entry(0),
                crate::background::sampler_entry(1),
                crate::background::texture_entry(2),
            ],
        });
        let blur_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ezdit-blur-layout"),
            entries: &[
                crate::background::uniform_entry(0),
                crate::background::sampler_entry(1),
                crate::background::texture_entry(2),
            ],
        });
        let composite_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ezdit-blur-composite-layout"),
            entries: &[
                crate::background::uniform_entry(0),
                crate::background::sampler_entry(1),
                crate::background::texture_entry(2),
            ],
        });
        let capture_pipeline = build_pipeline(
            device,
            "ezdit-blur-capture",
            include_str!("shaders/blur_capture.wgsl"),
            &capture_layout,
        );
        let blur_pipeline = build_pipeline(
            device,
            "ezdit-blur-separable",
            include_str!("shaders/blur_separable.wgsl"),
            &blur_layout,
        );
        let composite_pipeline = build_pipeline(
            device,
            "ezdit-blur-composite",
            include_str!("shaders/blur_composite.wgsl"),
            &composite_layout,
        );
        let capture_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ezdit-blur-capture-uniform"),
            contents: bytemuck::bytes_of(&CaptureUniform { uv_rect: [0.0; 4] }),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let blur_uniform_h = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ezdit-blur-uniform-h"),
            contents: bytemuck::bytes_of(&BlurUniform {
                step: [0.0; 4],
                scale: [0.0; 4],
            }),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let blur_uniform_v = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ezdit-blur-uniform-v"),
            contents: bytemuck::bytes_of(&BlurUniform {
                step: [0.0; 4],
                scale: [0.0; 4],
            }),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let composite_uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ezdit-blur-composite-uniform"),
            contents: bytemuck::bytes_of(&CompositeUniform {
                aabb: [0.0; 4],
                scale: [0.0; 4],
                block: [0.0; 4],
                block2: [0.0; 4],
                resolution: [0.0; 4],
            }),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        let scratch_a = OffscreenTarget::new(
            device,
            TARGET_SIZE,
            TARGET_SIZE,
            wgpu::TextureFormat::Rgba8Unorm,
        )?;
        let scratch_b = OffscreenTarget::new(
            device,
            TARGET_SIZE,
            TARGET_SIZE,
            wgpu::TextureFormat::Rgba8Unorm,
        )?;
        let make_group = |label: &str,
                          layout: &wgpu::BindGroupLayout,
                          uniform: &wgpu::Buffer,
                          view: &wgpu::TextureView| {
            device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some(label),
                layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: uniform.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(view),
                    },
                ],
            })
        };
        let blur_group_h = make_group(
            "ezdit-blur-group-h",
            &blur_layout,
            &blur_uniform_h,
            &scratch_a.view,
        );
        let blur_group_v = make_group(
            "ezdit-blur-group-v",
            &blur_layout,
            &blur_uniform_v,
            &scratch_b.view,
        );
        let composite_group = make_group(
            "ezdit-blur-composite-group",
            &composite_layout,
            &composite_uniform,
            &scratch_a.view,
        );
        Ok(Self {
            capture_pipeline,
            blur_pipeline,
            composite_pipeline,
            capture_layout,
            sampler,
            capture_uniform,
            blur_uniform_h,
            blur_uniform_v,
            composite_uniform,
            scratch_a,
            scratch_b,
            blur_group_h,
            blur_group_v,
            composite_group,
            capture_cached: None,
            draw: BlurDraw::default(),
        })
    }

    /// Drops the cached source bind group after the scene target is recreated.
    pub(crate) fn invalidate(&mut self) {
        self.capture_cached = None;
    }

    /// Resolves a scene blur sample into this pass's reusable geometry.
    pub(crate) fn prepare(
        &mut self,
        sample: &BlurSample,
        offset_x: f64,
        offset_y: f64,
        scale: f64,
        width: u32,
        height: u32,
    ) -> bool {
        sample.active
            && sample.opacity > 0.001
            && self
                .draw
                .write(sample, offset_x, offset_y, scale, width, height)
    }

    /// Draws the prepared block from `source` over `target`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        source: &wgpu::TextureView,
        target: &wgpu::TextureView,
        width: u32,
        height: u32,
        load: wgpu::LoadOp<wgpu::Color>,
    ) {
        let draw = self.draw;
        let uv_x = draw.bounds.x / f64::from(width);
        let uv_y = draw.bounds.y / f64::from(height);
        let uv_width = draw.bounds.width / f64::from(width);
        let uv_height = draw.bounds.height / f64::from(height);
        queue.write_buffer(
            &self.capture_uniform,
            0,
            bytemuck::bytes_of(&CaptureUniform {
                uv_rect: [uv_x as f32, uv_y as f32, uv_width as f32, uv_height as f32],
            }),
        );
        queue.write_buffer(
            &self.blur_uniform_h,
            0,
            bytemuck::bytes_of(&BlurUniform {
                step: [draw.step_x as f32, 0.0, 0.0, 0.0],
                scale: [
                    draw.uv_scale[0] as f32,
                    draw.uv_scale[1] as f32,
                    draw.uv_max[0] as f32,
                    draw.uv_max[1] as f32,
                ],
            }),
        );
        queue.write_buffer(
            &self.blur_uniform_v,
            0,
            bytemuck::bytes_of(&BlurUniform {
                step: [0.0, draw.step_y as f32, 0.0, 0.0],
                scale: [
                    draw.uv_scale[0] as f32,
                    draw.uv_scale[1] as f32,
                    draw.uv_max[0] as f32,
                    draw.uv_max[1] as f32,
                ],
            }),
        );
        queue.write_buffer(
            &self.composite_uniform,
            0,
            bytemuck::bytes_of(&CompositeUniform {
                aabb: [
                    draw.bounds.x as f32,
                    draw.bounds.y as f32,
                    draw.bounds.width as f32,
                    draw.bounds.height as f32,
                ],
                scale: [
                    draw.uv_scale[0] as f32,
                    draw.uv_scale[1] as f32,
                    draw.uv_max[0] as f32,
                    draw.uv_max[1] as f32,
                ],
                block: [
                    draw.center_x as f32,
                    draw.center_y as f32,
                    draw.half_width as f32,
                    draw.half_height as f32,
                ],
                block2: [
                    draw.rotation as f32,
                    draw.feather as f32,
                    draw.radius as f32,
                    draw.opacity as f32,
                ],
                resolution: [width as f32, height as f32, 0.0, 0.0],
            }),
        );

        let key = source as *const wgpu::TextureView as usize;
        if self
            .capture_cached
            .as_ref()
            .is_none_or(|(cached, _)| *cached != key)
        {
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("ezdit-blur-capture-group"),
                layout: &self.capture_layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: self.capture_uniform.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(source),
                    },
                ],
            });
            self.capture_cached = Some((key, group));
        }
        let Some((_, capture_group)) = self.capture_cached.as_ref() else {
            return;
        };

        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("ezdit-blur-capture-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &self.scratch_a.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_viewport(
                0.0,
                0.0,
                draw.target_width as f32,
                draw.target_height as f32,
                0.0,
                1.0,
            );
            pass.set_pipeline(&self.capture_pipeline);
            pass.set_bind_group(0, capture_group, &[]);
            pass.draw(0..4, 0..1);
        }
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("ezdit-blur-horizontal-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &self.scratch_b.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_viewport(
                0.0,
                0.0,
                draw.target_width as f32,
                draw.target_height as f32,
                0.0,
                1.0,
            );
            pass.set_pipeline(&self.blur_pipeline);
            pass.set_bind_group(0, &self.blur_group_h, &[]);
            pass.draw(0..4, 0..1);
        }
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("ezdit-blur-vertical-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &self.scratch_a.view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_viewport(
                0.0,
                0.0,
                draw.target_width as f32,
                draw.target_height as f32,
                0.0,
                1.0,
            );
            pass.set_pipeline(&self.blur_pipeline);
            pass.set_bind_group(0, &self.blur_group_v, &[]);
            pass.draw(0..4, 0..1);
        }
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("ezdit-blur-composite-pass"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: target,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load,
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            let scissor_x = draw.clip.x.max(0.0) as u32;
            let scissor_y = draw.clip.y.max(0.0) as u32;
            let scissor_width = draw.clip.width.min(f64::from(width)) as u32;
            let scissor_height = draw.clip.height.min(f64::from(height)) as u32;
            pass.set_scissor_rect(scissor_x, scissor_y, scissor_width, scissor_height);
            pass.set_pipeline(&self.composite_pipeline);
            pass.set_bind_group(0, &self.composite_group, &[]);
            pass.draw(0..4, 0..1);
        }
    }
}

/// Returns the number of blocks this pass will accept per frame.
#[must_use]
pub fn max_blur_blocks() -> usize {
    MAX_BLUR_BLOCKS
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> BlurSample {
        BlurSample {
            active: true,
            opacity: 1.0,
            center_x: 960.0,
            center_y: 540.0,
            half_width: 200.0,
            half_height: 120.0,
            rotation: 0.15,
            radius: 40.0,
            feather: 20.0,
            strength: 0.8,
        }
    }

    #[test]
    fn resolves_device_geometry() {
        let mut draw = BlurDraw::default();
        assert!(draw.write(&sample(), 0.0, 0.0, 1.0, 1920, 1080));
        assert!((draw.center_x - 960.0).abs() < 1e-6);
        assert!(draw.clip.width > 0.0 && draw.uv_scale[0] > 0.0);
        assert!(draw.target_width >= 8.0 && draw.target_width <= 512.0);
        assert!(draw.target_height >= 8.0 && draw.target_height <= 512.0);
    }

    #[test]
    fn rejects_offscreen_and_degenerate_blocks() {
        let mut draw = BlurDraw::default();
        let mut offscreen = sample();
        offscreen.center_x = -5000.0;
        assert!(!draw.write(&offscreen, 0.0, 0.0, 1.0, 1920, 1080));
        let mut tiny = sample();
        tiny.half_width = 0.1;
        assert!(!draw.write(&tiny, 0.0, 0.0, 1.0, 1920, 1080));
    }

    #[test]
    fn caps_at_eight_blocks() {
        assert_eq!(max_blur_blocks(), 8);
    }
}
