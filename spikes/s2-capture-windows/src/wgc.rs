//! Windows Graphics Capture (WGC) frame source.
//!
//! The spike intentionally keeps the simplest correct pipeline: WGC hands us a
//! D3D11 texture on the GPU, we copy it into a staging texture, map it once and
//! hand the CPU a BGRA buffer. That is enough to measure whether WGC can sustain
//! 1080p60 and to feed the encoder; a production recorder would keep the texture
//! on the GPU and hand it straight to the hardware encoder (noted in the PR).
//!
//! `Direct3D11CaptureFramePool::CreateFreeThreaded` lets the frame pool be read
//! from the encoder loop instead of requiring a UI dispatcher.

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

use crate::frame::Frame;
use crate::{Result, SpikeError};

/// An open capture session for one monitor.
pub struct ScreenCapture {
    device: ID3D11Device,
    context: ID3D11DeviceContext,
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    staging: Option<ID3D11Texture2D>,
    staging_size: (u32, u32),
}

impl ScreenCapture {
    /// Open the monitor at `display` (zero-based, as listed by `DisplayServices`).
    pub fn open(display: usize) -> Result<Self> {
        let device = create_device()?;
        // SAFETY: `device` is a live D3D11 device.
        let context = unsafe { device.GetImmediateContext() }
            .map_err(|error| SpikeError::win("ID3D11Device::GetImmediateContext", error))?;
        // SAFETY: `device` is live and implements IDXGIDevice.
        let dxgi: IDXGIDevice = device
            .cast()
            .map_err(|error| SpikeError::win("ID3D11Device::cast(IDXGIDevice)", error))?;
        // SAFETY: `dxgi` is a live DXGI device.
        let inspectable = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi) }
            .map_err(|error| SpikeError::win("CreateDirect3D11DeviceFromDXGIDevice", error))?;
        let direct3d: IDirect3DDevice = inspectable
            .cast()
            .map_err(|error| SpikeError::win("cast(IDirect3DDevice)", error))?;

        let displays = DisplayServices::FindAll()
            .map_err(|error| SpikeError::win("DisplayServices::FindAll", error))?;
        let ids = displays.as_slice();
        let display_index = display;
        let id = *ids.get(display_index).ok_or_else(|| {
            SpikeError::Unavailable(format!(
                "Display {display_index} does not exist; this machine reports {} display(s).",
                ids.len()
            ))
        })?;
        let item = GraphicsCaptureItem::TryCreateFromDisplayId(id).map_err(|error| {
            SpikeError::win("GraphicsCaptureItem::TryCreateFromDisplayId", error)
        })?;
        let size = item
            .Size()
            .map_err(|error| SpikeError::win("GraphicsCaptureItem::Size", error))?;
        if size.Width <= 0 || size.Height <= 0 {
            return Err(SpikeError::Unavailable(
                "The selected display reports an empty size.".to_owned(),
            ));
        }
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(
            &direct3d,
            DirectXPixelFormat::B8G8R8A8UIntNormalized,
            2,
            size,
        )
        .map_err(|error| {
            SpikeError::win("Direct3D11CaptureFramePool::CreateFreeThreaded", error)
        })?;
        let session = pool
            .CreateCaptureSession(&item)
            .map_err(|error| SpikeError::win("CreateCaptureSession", error))?;
        // Cursor capture is what the editor needs for auto-zoom; the border is
        // cosmetic and Windows 11 only, so a failure is not fatal.
        let _ = session.SetIsCursorCaptureEnabled(true);
        if let Err(error) = session.SetIsBorderRequired(false) {
            tracing::debug!("Capture border setting is not available: {error}");
        }
        session
            .StartCapture()
            .map_err(|error| SpikeError::win("GraphicsCaptureSession::StartCapture", error))?;
        tracing::info!(
            "WGC session started: {}x{} on display {}",
            size.Width,
            size.Height,
            display_index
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

    /// Pull the next frame if one is ready.
    ///
    /// WGC signals "no frame yet" as an error from `TryGetNextFrame`; the caller
    /// polls this from its capture loop, so that case is `Ok(None)`.
    pub fn try_next_frame(&mut self) -> Result<Option<Frame>> {
        let frame = match self.pool.TryGetNextFrame() {
            Ok(frame) => frame,
            Err(error) => {
                tracing::trace!("WGC frame not ready: {error}");
                return Ok(None);
            }
        };
        let pts_secs = frame
            .SystemRelativeTime()
            .map_err(|error| SpikeError::win("Direct3D11CaptureFrame::SystemRelativeTime", error))?
            .duration as f64
            / 10_000_000.0;
        let surface = frame
            .Surface()
            .map_err(|error| SpikeError::win("Direct3D11CaptureFrame::Surface", error))?;
        // SAFETY: WGC surfaces implement ID3D11Texture2D.
        let texture: ID3D11Texture2D = surface
            .cast()
            .map_err(|error| SpikeError::win("cast(ID3D11Texture2D)", error))?;
        let readback = self.read_back(&texture, pts_secs);
        let _ = frame.Close();
        readback.map(Some)
    }

    fn read_back(&mut self, texture: &ID3D11Texture2D, pts_secs: f64) -> Result<Frame> {
        let mut desc = D3D11_TEXTURE2D_DESC::default();
        // SAFETY: `texture` is live and `desc` is a valid out-parameter.
        unsafe { texture.GetDesc(&mut desc) };
        let width = desc.Width;
        let height = desc.Height;
        if width == 0 || height == 0 {
            return Err(SpikeError::Unavailable(
                "WGC delivered an empty frame.".to_owned(),
            ));
        }
        if self.staging.is_none() || self.staging_size != (width, height) {
            let mut staging: Option<ID3D11Texture2D> = None;
            // SAFETY: the device is live and the descriptor is fully initialised.
            unsafe {
                self.device
                    .CreateTexture2D(&staging_desc(width, height), None, Some(&mut staging))
            }
            .map_err(|error| SpikeError::win("ID3D11Device::CreateTexture2D(staging)", error))?;
            self.staging = staging;
            self.staging_size = (width, height);
        }
        let staging = self.staging.as_ref().ok_or_else(|| {
            SpikeError::Unavailable("The staging texture could not be created.".to_owned())
        })?;
        // SAFETY: both textures have the same size and format.
        unsafe { self.context.CopyResource(staging, texture) };
        let mut mapped = D3D11_MAPPED_SUBRESOURCE::default();
        // SAFETY: `staging` was created with CPU read access.
        unsafe {
            self.context
                .Map(staging, 0, D3D11_MAP_READ, 0, Some(&mut mapped))
        }
        .map_err(|error| SpikeError::win("ID3D11DeviceContext::Map", error))?;
        let row_pitch = mapped.RowPitch as usize;
        let tight_pitch = width as usize * 4;
        let mut bgra = vec![0_u8; tight_pitch * height as usize];
        if !mapped.pData.is_null() {
            // SAFETY: Map guarantees RowPitch * Height readable bytes until Unmap.
            let source = unsafe {
                std::slice::from_raw_parts(mapped.pData.cast::<u8>(), row_pitch * height as usize)
            };
            for row in 0..height as usize {
                let from = row * row_pitch;
                let to = row * tight_pitch;
                bgra[to..to + tight_pitch].copy_from_slice(&source[from..from + tight_pitch]);
            }
        }
        // SAFETY: unmapping the resource that was just mapped; result is a no-op.
        unsafe { self.context.Unmap(staging, 0) };
        Ok(Frame {
            pts_secs,
            width,
            height,
            bgra,
        })
    }
}

impl Drop for ScreenCapture {
    fn drop(&mut self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

fn create_device() -> Result<ID3D11Device> {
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
    .map_err(|error| SpikeError::win("D3D11CreateDevice", error))?;
    device.ok_or_else(|| {
        SpikeError::Unavailable(
            "D3D11 did not return a device; hardware capture is unavailable.".to_owned(),
        )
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

/// Frame pacing helper shared with the CLI: how many frames the run expects.
pub fn expected_frames(seconds: f64, fps: u32) -> u64 {
    (seconds.max(0.0) * f64::from(fps.max(1))).round() as u64
}
