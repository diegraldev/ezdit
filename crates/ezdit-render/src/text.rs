//! CPU text rasterisation and the textured-quad pipeline shared by captions and keystrokes.
//!
//! Captions and keystroke chips rasterise into a premultiplied RGBA buffer only when their
//! content, style or size changes; between changes the compositor reuses the uploaded texture and
//! only updates one opacity uniform. [`TextQuad`] owns the pipeline, sampler and uniform buffer so
//! both passes draw through the same code.

use crate::RenderError;
use crate::background::{sampler_entry, texture_entry, uniform_entry};
use ab_glyph::{Font, FontArc, PxScale, ScaleFont, point};
use wgpu::util::DeviceExt;

/// Bundled Geist sans face (OFL-1.1).
const GEIST: &[u8] = include_bytes!("../../../assets/fonts/Geist.ttf");
/// Bundled Geist Mono face (OFL-1.1).
const GEIST_MONO: &[u8] = include_bytes!("../../../assets/fonts/GeistMono.ttf");

/// Which bundled face a draw call uses.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum TextFace {
    /// Geist sans, used by captions.
    Sans,
    /// Geist Mono, used by keystroke chips.
    Mono,
}

/// A premultiplied RGBA8 raster target.
pub(crate) struct RasterImage {
    /// Width in pixels.
    pub(crate) width: u32,
    /// Height in pixels.
    pub(crate) height: u32,
    /// Row-major premultiplied RGBA8 pixels.
    pub(crate) pixels: Vec<u8>,
}

impl RasterImage {
    /// Creates a transparent image, reusing the allocation when the size is unchanged.
    pub(crate) fn resize(&mut self, width: u32, height: u32) {
        let width = width.max(1);
        let height = height.max(1);
        if self.width == width && self.height == height {
            self.clear();
            return;
        }
        self.width = width;
        self.height = height;
        self.pixels.clear();
        self.pixels.resize(width as usize * height as usize * 4, 0);
    }

    /// Clears every pixel to transparent black.
    pub(crate) fn clear(&mut self) {
        self.pixels.fill(0);
    }

    /// Source-over blends a premultiplied colour into one pixel.
    fn blend(&mut self, x: i32, y: i32, [r, g, b, a]: [f32; 4]) {
        if x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 {
            return;
        }
        let index = (y as usize * self.width as usize + x as usize) * 4;
        let inverse = 1.0 - a;
        for (offset, source) in [r, g, b].into_iter().enumerate() {
            let value = source + self.pixels[index + offset] as f32 / 255.0 * inverse;
            self.pixels[index + offset] = (value.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
        let alpha = a + self.pixels[index + 3] as f32 / 255.0 * inverse;
        self.pixels[index + 3] = (alpha.clamp(0.0, 1.0) * 255.0).round() as u8;
    }

    /// Fills a rounded rectangle, optionally stroking its 1px edge.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn rounded_rect(
        &mut self,
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        radius: f64,
        fill: [f32; 4],
        stroke: Option<[f32; 4]>,
    ) {
        if width <= 0.0 || height <= 0.0 {
            return;
        }
        let radius = radius.max(0.0).min(width * 0.5).min(height * 0.5);
        let left = x.floor().max(0.0) as i32;
        let top = y.floor().max(0.0) as i32;
        let right = (x + width).ceil().min(self.width as f64) as i32;
        let bottom = (y + height).ceil().min(self.height as f64) as i32;
        for py in top..bottom {
            for px in left..right {
                let sample_x = px as f64 + 0.5;
                let sample_y = py as f64 + 0.5;
                let distance = rounded_box_distance(
                    sample_x - (x + width * 0.5),
                    sample_y - (y + height * 0.5),
                    width * 0.5,
                    height * 0.5,
                    radius,
                );
                let inside = 1.0 - smoothstep(-0.75, 0.75, distance);
                if inside <= 0.0 {
                    continue;
                }
                // Canvas2D draws the plate first and the hairline on top.
                let alpha = fill[3] * inside as f32;
                self.blend(
                    px,
                    py,
                    [fill[0] * alpha, fill[1] * alpha, fill[2] * alpha, alpha],
                );
                if let Some(stroke_color) = stroke {
                    let edge = 1.0 - smoothstep(0.25, 1.25, distance.abs());
                    if edge > 0.0 {
                        let alpha = stroke_color[3] * edge as f32;
                        self.blend(
                            px,
                            py,
                            [
                                stroke_color[0] * alpha,
                                stroke_color[1] * alpha,
                                stroke_color[2] * alpha,
                                alpha,
                            ],
                        );
                    }
                }
            }
        }
    }
}

fn rounded_box_distance(x: f64, y: f64, half_width: f64, half_height: f64, radius: f64) -> f64 {
    let qx = x.abs() - half_width + radius;
    let qy = y.abs() - half_height + radius;
    let outside = (qx.max(0.0).powi(2) + qy.max(0.0).powi(2)).sqrt();
    outside + qx.max(qy).min(0.0) - radius
}

fn smoothstep(edge0: f64, edge1: f64, value: f64) -> f64 {
    if (edge1 - edge0).abs() <= f64::EPSILON {
        return if value < edge0 { 0.0 } else { 1.0 };
    }
    let t = ((value - edge0) / (edge1 - edge0)).clamp(0.0, 1.0);
    t * t * (3.0 - 2.0 * t)
}

/// Bundled fonts plus measurement and glyph rasterisation.
pub(crate) struct TextRasterizer {
    sans: FontArc,
    mono: FontArc,
}

impl TextRasterizer {
    /// Loads the bundled faces.
    pub(crate) fn new() -> Result<Self, RenderError> {
        let sans = FontArc::try_from_slice(GEIST).map_err(|error| RenderError::Setup {
            message: format!("caption font failed to load: {error}"),
        })?;
        let mono = FontArc::try_from_slice(GEIST_MONO).map_err(|error| RenderError::Setup {
            message: format!("keystroke font failed to load: {error}"),
        })?;
        Ok(Self { sans, mono })
    }

    fn font(&self, face: TextFace) -> &FontArc {
        match face {
            TextFace::Sans => &self.sans,
            TextFace::Mono => &self.mono,
        }
    }

    /// Width of one line in pixels.
    pub(crate) fn measure(&self, face: TextFace, size: f64, text: &str) -> f64 {
        let scaled = self
            .font(face)
            .as_scaled(PxScale::from(size.max(1.0) as f32));
        text.chars()
            .map(|character| {
                let id = scaled.glyph_id(character);
                f64::from(scaled.h_advance(id))
            })
            .sum()
    }

    /// Baseline that vertically centres text on `center_y` (Canvas2D `textBaseline = middle`).
    pub(crate) fn middle_baseline(&self, face: TextFace, size: f64, center_y: f64) -> f64 {
        let scaled = self
            .font(face)
            .as_scaled(PxScale::from(size.max(1.0) as f32));
        center_y + f64::from(scaled.ascent() + scaled.descent()) * 0.5
    }

    /// Draws one line of text with its left edge at `x` and baseline at `baseline`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw_text(
        &self,
        image: &mut RasterImage,
        face: TextFace,
        size: f64,
        text: &str,
        x: f64,
        baseline: f64,
        color: [f32; 4],
        shadow: bool,
    ) {
        let size = size.max(1.0) as f32;
        let font = self.font(face);
        let scaled = font.as_scaled(PxScale::from(size));
        let mut cursor = x;
        for character in text.chars() {
            let id = scaled.glyph_id(character);
            if shadow {
                let mut glyph = id.with_scale_and_position(
                    PxScale::from(size),
                    point(cursor as f32, (baseline + f64::from(size) * 0.04) as f32),
                );
                glyph.position.x += size * 0.02;
                draw_glyph(font, glyph, image, [0.0, 0.0, 0.0, 0.45]);
            }
            let glyph = id.with_scale_and_position(
                PxScale::from(size),
                point(cursor as f32, baseline as f32),
            );
            draw_glyph(font, glyph, image, color);
            cursor += f64::from(scaled.h_advance(id));
        }
    }
}

fn draw_glyph(font: &FontArc, glyph: ab_glyph::Glyph, image: &mut RasterImage, color: [f32; 4]) {
    let Some(outlined) = font.outline_glyph(glyph) else {
        return;
    };
    let bounds = outlined.px_bounds();
    outlined.draw(|gx, gy, coverage| {
        let alpha = coverage * color[3];
        if alpha <= 0.0 {
            return;
        }
        let x = bounds.min.x as i32 + gx as i32;
        let y = bounds.min.y as i32 + gy as i32;
        image.blend(
            x,
            y,
            [color[0] * alpha, color[1] * alpha, color[2] * alpha, alpha],
        );
    });
}

/// Parses a CSS hex or `rgb()/rgba()` colour into straight (non-premultiplied) 0..1 RGBA.
pub(crate) fn parse_color(value: &str) -> [f32; 4] {
    let value = value.trim();
    if let Some(inner) = value
        .strip_prefix("rgba(")
        .or_else(|| value.strip_prefix("rgb("))
        .and_then(|rest| rest.strip_suffix(')'))
    {
        let mut parts = inner.split(',').map(|part| part.trim().parse::<f64>());
        let r = parts.next().and_then(Result::ok).unwrap_or(0.0);
        let g = parts.next().and_then(Result::ok).unwrap_or(0.0);
        let b = parts.next().and_then(Result::ok).unwrap_or(0.0);
        let a = parts.next().and_then(Result::ok).unwrap_or(1.0);
        return [
            (r / 255.0) as f32,
            (g / 255.0) as f32,
            (b / 255.0) as f32,
            a.clamp(0.0, 1.0) as f32,
        ];
    }
    let hex = value.trim_start_matches('#');
    let expanded: String = match hex.len() {
        3 | 4 => hex
            .chars()
            .flat_map(|character| [character, character])
            .collect(),
        _ => hex.chars().take(8).collect(),
    };
    let channel = |index: usize| -> f32 {
        expanded
            .get(index * 2..index * 2 + 2)
            .and_then(|part| u8::from_str_radix(part, 16).ok())
            .unwrap_or(0) as f32
            / 255.0
    };
    let alpha = if expanded.len() >= 8 { channel(3) } else { 1.0 };
    [channel(0), channel(1), channel(2), alpha]
}

#[repr(C)]
#[derive(Clone, Copy, bytemuck::Pod, bytemuck::Zeroable)]
struct TextUniform {
    rect: [f32; 4],
    resolution: [f32; 4],
    params: [f32; 4],
}

impl TextUniform {
    fn zeroed() -> Self {
        Self {
            rect: [0.0; 4],
            resolution: [0.0; 4],
            params: [0.0; 4],
        }
    }
}

/// Reusable GPU surface for one rasterised text texture.
pub(crate) struct TextSurface {
    texture: Option<wgpu::Texture>,
    /// View of the current texture; `None` until the first upload.
    pub(crate) view: Option<wgpu::TextureView>,
    width: u32,
    height: u32,
}

impl TextSurface {
    /// Creates an empty surface.
    pub(crate) fn new() -> Self {
        Self {
            texture: None,
            view: None,
            width: 0,
            height: 0,
        }
    }

    /// Uploads premultiplied RGBA pixels, recreating the texture only on a size change.
    pub(crate) fn upload(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        image: &RasterImage,
    ) {
        let recreate =
            self.texture.is_none() || self.width != image.width || self.height != image.height;
        if recreate {
            let texture = device.create_texture(&wgpu::TextureDescriptor {
                label: Some("ezdit-text-surface"),
                size: wgpu::Extent3d {
                    width: image.width,
                    height: image.height,
                    depth_or_array_layers: 1,
                },
                mip_level_count: 1,
                sample_count: 1,
                dimension: wgpu::TextureDimension::D2,
                format: wgpu::TextureFormat::Rgba8Unorm,
                usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
                view_formats: &[],
            });
            self.view = Some(texture.create_view(&wgpu::TextureViewDescriptor::default()));
            self.texture = Some(texture);
            self.width = image.width;
            self.height = image.height;
        }
        let Some(texture) = self.texture.as_ref() else {
            return;
        };
        queue.write_texture(
            wgpu::TexelCopyTextureInfo {
                texture,
                mip_level: 0,
                origin: wgpu::Origin3d::ZERO,
                aspect: wgpu::TextureAspect::All,
            },
            &image.pixels,
            wgpu::TexelCopyBufferLayout {
                offset: 0,
                bytes_per_row: Some(image.width * 4),
                rows_per_image: Some(image.height),
            },
            wgpu::Extent3d {
                width: image.width,
                height: image.height,
                depth_or_array_layers: 1,
            },
        );
    }
}

/// Textured-quad pipeline used by the caption and keystroke passes.
pub(crate) struct TextQuad {
    pipeline: wgpu::RenderPipeline,
    layout: wgpu::BindGroupLayout,
    sampler: wgpu::Sampler,
    uniform: wgpu::Buffer,
    cached: Option<(usize, wgpu::BindGroup)>,
}

impl TextQuad {
    /// Creates the pipeline with a transparent-format target.
    pub(crate) fn new(device: &wgpu::Device) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("ezdit-text"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders/text.wgsl").into()),
        });
        let layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("ezdit-text-layout"),
            entries: &[uniform_entry(0), sampler_entry(1), texture_entry(2)],
        });
        let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
            label: Some("ezdit-text-pipeline-layout"),
            bind_group_layouts: &[Some(&layout)],
            immediate_size: 0,
        });
        let pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("ezdit-text-pipeline"),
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
        });
        let sampler = device.create_sampler(&wgpu::SamplerDescriptor {
            label: Some("ezdit-text-sampler"),
            address_mode_u: wgpu::AddressMode::ClampToEdge,
            address_mode_v: wgpu::AddressMode::ClampToEdge,
            mag_filter: wgpu::FilterMode::Linear,
            min_filter: wgpu::FilterMode::Linear,
            ..Default::default()
        });
        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("ezdit-text-uniform"),
            contents: bytemuck::bytes_of(&TextUniform::zeroed()),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });
        Self {
            pipeline,
            layout,
            sampler,
            uniform,
            cached: None,
        }
    }

    /// Draws the text texture over a target rect.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn draw(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        encoder: &mut wgpu::CommandEncoder,
        view: &wgpu::TextureView,
        rect: [f32; 4],
        resolution: [f32; 2],
        opacity: f32,
        target: &wgpu::TextureView,
        load: wgpu::LoadOp<wgpu::Color>,
    ) {
        let uniform = TextUniform {
            rect,
            resolution: [resolution[0], resolution[1], 0.0, 0.0],
            params: [opacity, 0.0, 0.0, 0.0],
        };
        queue.write_buffer(&self.uniform, 0, bytemuck::bytes_of(&uniform));
        let key = view as *const wgpu::TextureView as usize;
        if self
            .cached
            .as_ref()
            .is_none_or(|(cached, _)| *cached != key)
        {
            let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
                label: Some("ezdit-text-bind-group"),
                layout: &self.layout,
                entries: &[
                    wgpu::BindGroupEntry {
                        binding: 0,
                        resource: self.uniform.as_entire_binding(),
                    },
                    wgpu::BindGroupEntry {
                        binding: 1,
                        resource: wgpu::BindingResource::Sampler(&self.sampler),
                    },
                    wgpu::BindGroupEntry {
                        binding: 2,
                        resource: wgpu::BindingResource::TextureView(view),
                    },
                ],
            });
            self.cached = Some((key, group));
        }
        let Some((_, group)) = self.cached.as_ref() else {
            return;
        };
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("ezdit-text-pass"),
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
        pass.set_pipeline(&self.pipeline);
        pass.set_bind_group(0, group, &[]);
        pass.draw(0..4, 0..1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_hex_and_rgba_colours() {
        assert_eq!(parse_color("#ffffff"), [1.0, 1.0, 1.0, 1.0]);
        assert_eq!(parse_color("#000"), [0.0, 0.0, 0.0, 1.0]);
        let color = parse_color("rgba(8, 10, 13, 0.78)");
        assert!((color[0] - 8.0 / 255.0).abs() < 1e-6);
        assert!((color[3] - 0.78).abs() < 1e-6);
    }

    #[test]
    fn measures_text_and_draws_pixels() {
        let rasterizer = TextRasterizer::new().expect("bundled fonts");
        assert!(rasterizer.measure(TextFace::Sans, 32.0, "Hello") > 10.0);
        let mut image = RasterImage {
            width: 64,
            height: 64,
            pixels: vec![0; 64 * 64 * 4],
        };
        image.rounded_rect(0.0, 0.0, 64.0, 64.0, 8.0, [0.5, 0.5, 0.5, 1.0], None);
        let baseline = rasterizer.middle_baseline(TextFace::Sans, 32.0, 32.0);
        rasterizer.draw_text(
            &mut image,
            TextFace::Sans,
            32.0,
            "Hi",
            6.0,
            baseline,
            [1.0, 1.0, 1.0, 1.0],
            false,
        );
        assert!(image.pixels.iter().any(|value| *value > 200));
    }

    #[test]
    fn resizing_reuses_the_buffer() {
        let mut image = RasterImage {
            width: 4,
            height: 4,
            pixels: vec![0; 64],
        };
        let capacity = image.pixels.capacity();
        image.resize(4, 4);
        assert_eq!(capacity, image.pixels.capacity());
    }
}
