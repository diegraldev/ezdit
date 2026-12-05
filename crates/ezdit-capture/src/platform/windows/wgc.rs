//! Windows Graphics Capture source for monitors and windows.
//!
//! WGC hands us a D3D11 texture on the GPU; we copy it into a staging texture, map it once and
//! hand the CPU a tightly packed RGBA buffer. A production recorder can later share the texture
//! with the hardware encoder, but the readback is what makes the 60 fps session work with the
//! portable encoder seam.
//!
//! The frame pool is created free-threaded so the capture loop owns it outright; no UI dispatcher
//! or message loop is required. The cursor is disabled in the capture because the editor draws its
//! own cursor from telemetry.

use super::protocol::{CaptureTarget, bgra_to_rgba};
use crate::{CaptureError, CapturedFrame};
use windows::Graphics::Capture::{
    Direct3D11CaptureFramePool, GraphicsCaptureItem, GraphicsCaptureSession,
};
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::Display::DisplayServices;
use windows::Win32::Graphics::Direct3D::D3D_FEATURE_LEVEL_11_0;
use windows::Win32::Graphics::Direct3D11::{
    D3D11_CPU_ACCESS_READ, D3D11_CREATE_DEVICE_BGRA_SUPPORT, D3D11_MAP_READ,
    D3D11_MAPPED_SUBRESOURCE, D3D11_SDK_VERSION, D3D11_TEXTURE2D_DESC, D3D11_USAGE_STAGING,
    D3D11CreateDevice, ID3D11Device, ID3D11DeviceContext, ID3D11Texture2D,
};
use windows::Win32::Graphics::Dxgi::Common::{DXGI_FORMAT_B8G8R8A8_UNORM, DXGI_SAMPLE_DESC};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::System::WinRT::Direct3D11::CreateDirect3D11DeviceFromDXGIDevice;
use windows::core::Interface;

/// A one-pixel readback of the captured surface, in RGBA8.
pub(crate) struct Frame {
    /// QPC timestamp in seconds.
    pub pts_secs: f64,
    /// Frame width in pixels.
    pub width: u32,
    /// Frame height in pixels.
    pub height: u32,
    /// `width * height * 4` bytes of RGBA8.
    pub rgba: Vec<u8>,
}

/// An open capture session for one monitor or window.
pub(crate) struct ScreenCapture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    staging: Option<ID3D11Texture2D>,
    staging_size: (u32, u32),
}

impl ScreenCapture {
    /// Opens a WGC session for the selected target.
    pub(crate) fn open(target: CaptureTarget) -> Result<Self, CaptureError> {
        let device = create_device()?;
        // SAFETY: `device` is a live D3D11 device.
        let context = unsafe { device.GetImmediateContext() }
            .map_err(|error| win("ID3D11Device::GetImmediateContext", error))?;
        // SAFETY: `device` is live and implements IDXGIDevice.
        let dxgi: IDXGIDevice = device
            .cast()
            .map_err(|error| win("ID3D11Device::cast(IDXGIDevice)", error))?;
        // SAFETY: `dxgi` is a live DXGI device.
        let inspectable = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .map_err(|error| win("CreateDirect3D11DeviceFromDXGIDevice", error))?;
        let direct3d: IDirect3DDevice = inspectable
            .cast()
            .map_err(|error| win("cast(IDirect3DDevice)", error))?;

        let item = capture_item(target)?;
        let size = item
            .Size()
            .map_err(|error| win("GraphicsCaptureItem::Size", error))?;
        if size.Width <= 0 || size.Height <= 0 {
            return Err(CaptureError::SurfaceGone);
        }
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &direct3d,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )
        .map_err(|error| win("Direct3D11CaptureFramePool::CreateFreeThreaded", error))?;
        let session = pool
            .CreateCaptureSession(&item)
            .map_err(|error| win("CreateCaptureSession", error))?;
        // We render our own cursor from telemetry, so the system cursor must stay out of the
        // picture. The border is cosmetic and Windows 11 only; a failure is not fatal.
        if let Err(error) = session.SetIsCursorCaptureEnabled(false) {
            tracing::debug!("WGC cursor setting is not available: {error}");
        }
        if let Err(error) = session.SetIsBorderRequired(false) {
            tracing::debug!("WGC border setting is not available: {error}");
        }
        session
            .StartCapture()
            .map_err(|error| win("GraphicsCaptureSession::StartCapture", error))?;
        tracing::info!(
            "WGC session started: {}x{} ({target:?})",
            size.Width,
            size.Height
        );
        Ok(Self {
            device,
            context,
            pool,
            session,
            staging: None,
            staging_size: (0, 0),
        })
    }

    /// Pulls the next frame when WGC has one ready.
    ///
    /// WGC reports "no frame yet" as an error from `TryGetNextFrame`; the caller polls us, so that
    /// case is `Ok(None)`.
    pub(crate) fn try_next_frame(&mut self) -> Result<Option<Frame>, CaptureError> {
        let frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            Err(error) => {
                tracing::trace!("WGC frame not ready: {error}");
                return Ok(None);
            }
        };
        let pts_secs = frame
            .SystemRelativeTime()
            .map_err(|error| win("Direct3D11CaptureFrame::SystemRelativeTime", error))?
            .duration as f64
            / 10_000_000.0;
        let surface = frame
            .Surface()
            .map_err(|error| win("Direct3D11CaptureFrame::Surface", error))?;
        // SAFETY: WGC surfaces implement ID3D11Texture2D.
        let texture: ID3D11Texture2D = surface
            .cast()
            .map_err(|error| win("cast(ID3D11Texture2D)", error))?;
        let readback = self.read_back(&texture, pts_secs);
        let _ = frame.Close();
        readback.map(Some)
    }

    fn read_back(
        &mut self,
        texture: &ID3D11Texture2D,
        pts_secs: f64,
    ) -> Result<Frame, CaptureError> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: `texture` is live and `desc` is a valid out-parameter.
        unsafe { texture.GetDesc(&mut desc) };
        let width = desc.Width;
        let height = desc.Height;
        if width == 0 || height == 0 {
            return Err(CaptureError::SurfaceGone);
        }
        if self.staging.is_none() || self.staging_size != (width, height) {
            let mut staging: Option<ID3D11Texture2D> = None;
            // SAFETY: the device is live and the descriptor is fully initialised.
            unsafe {
                self.device
                    .CreateTexture2D(&staging_desc(width, height), None, Some(&mut staging))
            }
            .map_err(|error| win("ID3D11Device::CreateTexture2D(staging)", error))?;
            self.staging = staging;
            self.staging_size = (width, height);
        }
        let staging = self
            .staging
            .as_ref()
            .ok_or_else(|| start("the capture staging texture could not be created."))?;
        // SAFETY: both textures have the same size and format.
        unsafe { self.context.CopyResource(staging, texture) };
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: `staging` was created with CPU read access.
        unsafe {
            self.context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
        }
        .map_err(|error| win("ID3D11DeviceContext::Map", error))?;
        let row_pitch = mapped.RowPitch as usize;
        let tight_pitch = width as usize * 4;
        let mut rgba = vec![0_u8; tight_pitch * height as usize];
        if !mapped.pData.is_null() {
            // SAFETY: Map guarantees RowPitch * Height readable bytes until Unmap.
            let source = unsafe {
                std::slice::from_raw_parts(mapped.pData.cast::<u8>(), row_pitch * height as usize)
            };
            for row in 0..height as usize {
                let from = row * row_pitch;
                let to = row * tight_pitch;
                rgba[to..to + tight_pitch].copy_from_slice(&source[from..from + tight_pitch]);
            }
        }
        // SAFETY: unmapping the resource that was just mapped; the result is a no-op.
        unsafe { self.context.Unmap(staging, 0) };
        bgra_to_rgba(&mut rgba);
        Ok(Frame {
            pts_secs,
            width,
            height,
            rgba,
        })
    }
}

impl Drop for ScreenCapture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn capture_item(target: CaptureTarget) -> Result<GraphicsCaptureItem, CaptureError> {
    match target {
        CaptureTarget::Display(index) => {
            let displays = DisplayServices::FindAll()
                .map_err(|error| win("DisplayServices::FindAll", error))?;
            let ids = displays.as_slice();
            let id = *ids.get(index as usize).ok_or_else(|| {
                start(format!(
                    "display {index} does not exist; this machine reports {} display(s).",
                    ids.len()
                ))
            })?;
            GraphicsCaptureItem::TryCreateFromDisplayId(id)
                .map_err(|error| win("GraphicsCaptureItem::TryCreateFromDisplayId", error))
        }
        CaptureTarget::Window(handle) => {
            let window_id = windows::UI::WindowId { Value: handle };
            GraphicsCaptureItem::TryCreateFromWindowId(window_id)
                .map_err(|error| win("GraphicsCaptureItem::TryCreateFromWindowId", error))
        }
    }
}

fn create_device() -> Result<ID3D11Device, CaptureError> {
    let mut device: Option<ID3D11Device> = None;
    let mut context: Option<ID3D11DeviceContext> = None;
    // SAFETY: all out-parameters are valid stack slots; no adapter means "default".
    unsafe {
        D3D11CreateDevice(
            None::<&windows::Win32::Graphics::Dxgi::IDXGIAdapter>,
            windows::Win32::Graphics::Direct3D::D3D_DRIVER_TYPE_HARDWARE,
            windows::Win32::Foundation::HMODULE::default(),
            D3D11_CREATE_DEVICE_BGRA_SUPPORT,
            Some(&[D3D_FEATURE_LEVEL_11_0]),
            D3D11_SDK_VERSION,
            Some(&mut device),
            None,
            Some(&mut context),
        )
    }
    .map_err(|error| win("D3D11CreateDevice", error))?;
    device.ok_or_else(|| {
        start("Direct3D 11 did not return a device; screen capture is unavailable on this machine.")
    })
}

fn staging_desc(width: u32, height: u32) -> D3D11_TEXTURE2D_DESC {
    D3D11_TEXTURE2D_DESC {
        Width: width,
        Height: height,
        MipLevels: 1,
        ArraySize: 1,
        Format: DXGI_FORMAT_B8G8R8A8_UNORM,
        SampleDesc: DXGI_SAMPLE_DESC {
            Count: 1,
            Quality: 0,
        },
        Usage: D3D11_USAGE_STAGING,
        BindFlags: 0,
        CPUAccessFlags: D3D11_CPU_ACCESS_READ.0 as u32,
        MiscFlags: 0,
    }
}

/// Captures frames until the stop flag is raised.
pub(crate) fn run(
    target: CaptureTarget,
    frame_rate: f64,
    origin_qpc: f64,
    sink: crate::platform_windows::SharedSink,
    stop: std::sync::Arc<std::sync::atomic::AtomicBool>,
    ready: std::sync::mpsc::Sender<Result<(), CaptureError>>,
) {
    use std::sync::atomic::Ordering;
    use std::time::Duration;

    let mut capture = match ScreenCapture::open(target) {
        Ok(capture) => {
            let _ = ready.send(Ok(()));
            capture
        }
        Err(error) => {
            let _ = ready.send(Err(error));
            return;
        }
    };
    let interval = 1.0 / frame_rate.clamp(1.0, 240.0);
    let mut last_sent = f64::NEG_INFINITY;
    let mut skipped = 0_u64;
    while !stop.load(Ordering::Relaxed) {
        match capture.try_next_frame() {
            Ok(Some(frame)) => {
                if frame.pts_secs - last_sent < interval - 1e-6 {
                    skipped += 1;
                    continue;
                }
                last_sent = frame.pts_secs;
                crate::platform_windows::deliver(
                    &sink,
                    CapturedFrame {
                        timestamp: (frame.pts_secs - origin_qpc).max(0.0),
                        kind: crate::AssetKind::Screen,
                        width: frame.width,
                        height: frame.height,
                        rgba: frame.rgba,
                    },
                );
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(2)),
            Err(error) => {
                tracing::error!(%error, "WGC capture stopped");
                break;
            }
        }
    }
    tracing::info!("WGC capture stopped ({skipped} frames paced out)");
}

fn win(call: &'static str, error: windows::core::Error) -> CaptureError {
    tracing::debug!(call, %error, "Windows call failed");
    start(format!("the capture API failed in {call}: {error}"))
}

fn start(message: impl Into<String>) -> CaptureError {
    CaptureError::Start {
        message: message.into(),
    }
}
