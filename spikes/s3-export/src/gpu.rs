//! Offscreen wgpu scene -> BT.709 NV12 compute conversion -> triple-buffered
//! asynchronous readback.
//!
//! The convert passes write a tight NV12 frame directly into a storage buffer
//! (Y and UV packed into u32 words), so the CPU readback is one memcpy with no
//! row padding or channel stripping.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Instant;

use anyhow::{Context, Result, bail};
use wgpu::util::DeviceExt;

const SLOTS: usize = 3;

/// CPU-side cost of recording and submitting one frame.
#[derive(Clone, Copy, Default)]
pub struct FrameTiming {
    /// Time spent recording and submitting the frame on the CPU.
    pub submit_us: f64,
}

struct MapState {
    done: AtomicUsize,
    failed: AtomicBool,
}

struct Slot {
    rgba_view: wgpu::TextureView,
    nv12: wgpu::Buffer,
    staging: wgpu::Buffer,
    scene_bg: wgpu::BindGroup,
    y_bg: wgpu::BindGroup,
    uv_bg: wgpu::BindGroup,
    uniform: wgpu::Buffer,
    mapped: Arc<MapState>,
    in_flight: bool,
    submitted_at: Option<Instant>,
}

/// Owns the wgpu device, the pipelines and three fully independent frame slots.
pub struct Renderer {
    device: wgpu::Device,
    queue: wgpu::Queue,
    width: u32,
    height: u32,
    scene_pipeline: wgpu::RenderPipeline,
    y_pipeline: wgpu::ComputePipeline,
    uv_pipeline: wgpu::ComputePipeline,
    slots: Vec<Slot>,
    /// Adapter name, backend and device type, for the metrics line.
    pub adapter_summary: String,
    /// Size of one tight NV12 frame in bytes.
    pub frame_bytes: usize,
}

impl Renderer {
    /// Creates the device and all per-slot resources for an offscreen surface.
    pub fn new(width: u32, height: u32) -> Result<Self> {
        // Y and UV pack four samples per `u32`, so a non-multiple-of-4 width
        // would silently shift every row and grow a skewed frame.
        if !width.is_multiple_of(4) || !height.is_multiple_of(2) {
            bail!(
                "NV12 packs 4 pixels per word: width must be a multiple of 4 and \
                 height even, got {width}x{height}"
            );
        }
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            force_fallback_adapter: false,
            compatible_surface: None,
            apply_limit_buckets: false,
        }))
        .context("no wgpu adapter available (is a GPU driver installed?)")?;
        let info = adapter.get_info();
        let adapter_summary = format!("{} ({:?}, {:?})", info.name, info.backend, info.device_type);
        let (device, queue) = pollster::block_on(adapter.request_device(&wgpu::DeviceDescriptor {
            label: Some("spike-s3-export"),
            ..Default::default()
        }))
        .context("could not create a wgpu device")?;

        let scene_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("scene"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders/scene.wgsl").into()),
        });
        let y_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("convert-y"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders/convert_y.wgsl").into()),
        });
        let uv_module = device.create_shader_module(wgpu::ShaderModuleDescriptor {
            label: Some("convert-uv"),
            source: wgpu::ShaderSource::Wgsl(include_str!("shaders/convert_uv.wgsl").into()),
        });

        let scene_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("scene-layout"),
            entries: &[wgpu::BindGroupLayoutEntry {
                binding: 0,
                visibility: wgpu::ShaderStages::VERTEX_FRAGMENT,
                ty: wgpu::BindingType::Buffer {
                    ty: wgpu::BufferBindingType::Uniform,
                    has_dynamic_offset: false,
                    min_binding_size: None,
                },
                count: None,
            }],
        });

        let compute_layout = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor {
            label: Some("convert-layout"),
            entries: &[
                wgpu::BindGroupLayoutEntry {
                    binding: 0,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Texture {
                        sample_type: wgpu::TextureSampleType::Float { filterable: false },
                        view_dimension: wgpu::TextureViewDimension::D2,
                        multisampled: false,
                    },
                    count: None,
                },
                wgpu::BindGroupLayoutEntry {
                    binding: 1,
                    visibility: wgpu::ShaderStages::COMPUTE,
                    ty: wgpu::BindingType::Buffer {
                        ty: wgpu::BufferBindingType::Storage { read_only: false },
                        has_dynamic_offset: false,
                        min_binding_size: None,
                    },
                    count: None,
                },
            ],
        });

        let scene_pipeline_layout =
            device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
                label: Some("scene-pipeline-layout"),
                bind_group_layouts: &[Some(&scene_layout)],
                immediate_size: 0,
            });
        let scene_pipeline = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("scene-pipeline"),
            layout: Some(&scene_pipeline_layout),
            vertex: wgpu::VertexState {
                module: &scene_module,
                entry_point: Some("vs_main"),
                compilation_options: Default::default(),
                buffers: &[],
            },
            primitive: wgpu::PrimitiveState::default(),
            depth_stencil: None,
            multisample: wgpu::MultisampleState::default(),
            fragment: Some(wgpu::FragmentState {
                module: &scene_module,
                entry_point: Some("fs_main"),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState {
                    format: wgpu::TextureFormat::Rgba8Unorm,
                    blend: None,
                    write_mask: wgpu::ColorWrites::ALL,
                })],
            }),
            multiview_mask: None,
            cache: None,
        });

        let y_pipeline =
            compute_pipeline(&device, &y_module, &compute_layout, "convert-y-pipeline");
        let uv_pipeline =
            compute_pipeline(&device, &uv_module, &compute_layout, "convert-uv-pipeline");

        let frame_bytes = (width * height * 3 / 2) as usize;
        let mut slots = Vec::with_capacity(SLOTS);
        for _ in 0..SLOTS {
            slots.push(Slot::new(
                &device,
                width,
                height,
                frame_bytes,
                &scene_layout,
                &compute_layout,
            ));
        }

        Ok(Self {
            device,
            queue,
            width,
            height,
            scene_pipeline,
            y_pipeline,
            uv_pipeline,
            slots,
            adapter_summary,
            frame_bytes,
        })
    }

    /// Index of a slot that is not in flight, if any.
    pub fn free_slot(&self) -> Option<usize> {
        self.slots.iter().position(|slot| !slot.in_flight)
    }

    /// Records scene render + Y/UV compute + NV12 copy and submits them.
    pub fn submit_frame(&mut self, slot: usize, time_s: f32) -> Result<FrameTiming> {
        let started = Instant::now();
        let (width, height) = (self.width, self.height);
        let frame_bytes = self.frame_bytes as u64;
        let slot = &mut self.slots[slot];
        if slot.in_flight {
            bail!("slot is already in flight");
        }

        let uniforms = [time_s, 0.0, 0.0, 0.0];
        self.queue
            .write_buffer(&slot.uniform, 0, bytemuck::cast_slice(&uniforms));

        let mut encoder = self
            .device
            .create_command_encoder(&wgpu::CommandEncoderDescriptor {
                label: Some("frame"),
            });

        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("scene"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &slot.rgba_view,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations {
                        load: wgpu::LoadOp::Clear(wgpu::Color::BLACK),
                        store: wgpu::StoreOp::Store,
                    },
                })],
                depth_stencil_attachment: None,
                timestamp_writes: None,
                occlusion_query_set: None,
                multiview_mask: None,
            });
            pass.set_pipeline(&self.scene_pipeline);
            pass.set_bind_group(0, &slot.scene_bg, &[]);
            pass.draw(0..3, 0..1);
        }

        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("convert-y"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.y_pipeline);
            pass.set_bind_group(0, &slot.y_bg, &[]);
            pass.dispatch_workgroups(width.div_ceil(64), height.div_ceil(16), 1);
        }
        {
            let mut pass = encoder.begin_compute_pass(&wgpu::ComputePassDescriptor {
                label: Some("convert-uv"),
                timestamp_writes: None,
            });
            pass.set_pipeline(&self.uv_pipeline);
            pass.set_bind_group(0, &slot.uv_bg, &[]);
            pass.dispatch_workgroups((width / 2).div_ceil(32), (height / 2).div_ceil(16), 1);
        }

        encoder.copy_buffer_to_buffer(&slot.nv12, 0, &slot.staging, 0, frame_bytes);
        slot.mapped.done.store(0, Ordering::SeqCst);
        slot.mapped.failed.store(false, Ordering::SeqCst);
        self.queue.submit(Some(encoder.finish()));

        // Map only after submission: a pending map makes the buffer unusable to
        // the GPU, so it must not precede `submit`.
        let state = Arc::clone(&slot.mapped);
        slot.staging
            .map_async(wgpu::MapMode::Read, .., move |result| {
                if result.is_err() {
                    state.failed.store(true, Ordering::SeqCst);
                }
                state.done.fetch_add(1, Ordering::SeqCst);
            });

        slot.in_flight = true;
        slot.submitted_at = Some(Instant::now());
        Ok(FrameTiming {
            submit_us: started.elapsed().as_secs_f64() * 1e6,
        })
    }

    /// Non-blocking poll that also fires map callbacks.
    pub fn poll(&self) -> Result<()> {
        self.device
            .poll(wgpu::PollType::Poll)
            .map_err(|error| anyhow::anyhow!("wgpu poll failed: {error}"))?;
        Ok(())
    }

    /// Blocks until all submitted work (including the mapping) is done.
    pub fn wait_idle(&self) -> Result<()> {
        self.device
            .poll(wgpu::PollType::wait_indefinitely())
            .map_err(|error| anyhow::anyhow!("wgpu wait failed: {error}"))?;
        Ok(())
    }

    /// True when the slot's staging buffer is mapped.
    pub fn is_ready(&self, slot: usize) -> bool {
        let slot = &self.slots[slot];
        slot.in_flight && slot.mapped.done.load(Ordering::SeqCst) == 1
    }

    /// True when the slot is in flight and its mapping callback failed.
    pub fn failed(&self, slot: usize) -> bool {
        self.slots[slot].mapped.failed.load(Ordering::SeqCst)
    }

    /// Number of slots currently submitted to the GPU.
    pub fn in_flight(&self) -> usize {
        self.slots.iter().filter(|slot| slot.in_flight).count()
    }

    /// Copies the mapped NV12 frame into `out`, frees the slot and returns the
    /// submission-to-mapped latency in microseconds.
    pub fn write_frame(&mut self, slot: usize, out: &mut Vec<u8>) -> Result<f64> {
        let frame_bytes = self.frame_bytes;
        let slot = &mut self.slots[slot];
        if !slot.in_flight || slot.mapped.done.load(Ordering::SeqCst) != 1 {
            bail!("slot is not ready; call poll/wait first");
        }
        if slot.mapped.failed.load(Ordering::SeqCst) {
            bail!("staging buffer mapping failed");
        }
        let readback_us = slot
            .submitted_at
            .map(|at| at.elapsed().as_secs_f64() * 1e6)
            .unwrap_or_default();

        out.clear();
        {
            let mapped = slot
                .staging
                .get_mapped_range(..)
                .map_err(|error| anyhow::anyhow!("could not read the staging buffer: {error}"))?;
            out.extend_from_slice(&mapped[..frame_bytes]);
        }

        slot.staging.unmap();
        slot.in_flight = false;
        slot.submitted_at = None;
        Ok(readback_us)
    }
}

impl Slot {
    fn new(
        device: &wgpu::Device,
        width: u32,
        height: u32,
        frame_bytes: usize,
        scene_layout: &wgpu::BindGroupLayout,
        compute_layout: &wgpu::BindGroupLayout,
    ) -> Self {
        let rgba = device.create_texture(&wgpu::TextureDescriptor {
            label: Some("scene-color"),
            size: wgpu::Extent3d {
                width,
                height,
                depth_or_array_layers: 1,
            },
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: wgpu::TextureFormat::Rgba8Unorm,
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT | wgpu::TextureUsages::TEXTURE_BINDING,
            view_formats: &[],
        });
        let rgba_view = rgba.create_view(&Default::default());

        let nv12 = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("nv12-gpu"),
            size: frame_bytes as wgpu::BufferAddress,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let staging = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("nv12-readback"),
            size: frame_bytes as wgpu::BufferAddress,
            usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ,
            mapped_at_creation: false,
        });

        let uniform = device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: Some("scene-globals"),
            contents: bytemuck::cast_slice(&[0.0f32, 0.0, 0.0, 0.0]),
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        });

        let scene_bg = device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: Some("scene-bg"),
            layout: scene_layout,
            entries: &[wgpu::BindGroupEntry {
                binding: 0,
                resource: uniform.as_entire_binding(),
            }],
        });
        let y_bg = compute_bind_group(device, compute_layout, &rgba_view, &nv12, "y-bg");
        let uv_bg = compute_bind_group(device, compute_layout, &rgba_view, &nv12, "uv-bg");

        Self {
            rgba_view,
            nv12,
            staging,
            scene_bg,
            y_bg,
            uv_bg,
            uniform,
            mapped: Arc::new(MapState {
                done: AtomicUsize::new(0),
                failed: AtomicBool::new(false),
            }),
            in_flight: false,
            submitted_at: None,
        }
    }
}

fn compute_bind_group(
    device: &wgpu::Device,
    layout: &wgpu::BindGroupLayout,
    src: &wgpu::TextureView,
    dst: &wgpu::Buffer,
    label: &str,
) -> wgpu::BindGroup {
    device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: Some(label),
        layout,
        entries: &[
            wgpu::BindGroupEntry {
                binding: 0,
                resource: wgpu::BindingResource::TextureView(src),
            },
            wgpu::BindGroupEntry {
                binding: 1,
                resource: dst.as_entire_binding(),
            },
        ],
    })
}

fn compute_pipeline(
    device: &wgpu::Device,
    module: &wgpu::ShaderModule,
    layout: &wgpu::BindGroupLayout,
    label: &str,
) -> wgpu::ComputePipeline {
    let pipeline_layout = device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor {
        label: Some(label),
        bind_group_layouts: &[Some(layout)],
        immediate_size: 0,
    });
    device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
        label: Some(label),
        layout: Some(&pipeline_layout),
        module,
        entry_point: Some("main"),
        compilation_options: Default::default(),
        cache: None,
    })
}
