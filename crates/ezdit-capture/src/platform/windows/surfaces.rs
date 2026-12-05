//! The Windows surface picker: monitors from DisplayServices, top-level windows from Win32.

use crate::{CaptureError, CaptureSurface, CaptureSurfaceInfo};
use windows::Graphics::Capture::GraphicsCaptureItem;
use windows::Graphics::Display::DisplayServices;
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GWL_EXSTYLE, GWL_STYLE, GetWindowLongW, GetWindowRect, GetWindowTextLengthW,
    GetWindowTextW, IsIconic, IsWindowVisible, WS_CHILD, WS_EX_TOOLWINDOW,
};
use windows::core::BOOL;

/// Lists monitors and capturable top-level windows.
pub(crate) fn list_surfaces() -> Result<Vec<CaptureSurfaceInfo>, CaptureError> {
    let mut surfaces = list_displays()?;
    surfaces.extend(list_windows());
    Ok(surfaces)
}

fn list_displays() -> Result<Vec<CaptureSurfaceInfo>, CaptureError> {
    let displays = DisplayServices::FindAll().map_err(|error| {
        tracing::debug!(%error, "DisplayServices::FindAll failed");
        CaptureError::Start {
            message: format!("the display list could not be read: {error}"),
        }
    })?;
    let ids = displays.as_slice();
    let mut surfaces = Vec::with_capacity(ids.len());
    for (index, id) in ids.iter().enumerate() {
        let size = GraphicsCaptureItem::TryCreateFromDisplayId(*id)
            .ok()
            .and_then(|item| item.Size().ok())
            .map(|size| (size.Width.max(0) as u32, size.Height.max(0) as u32))
            .unwrap_or((0, 0));
        surfaces.push(CaptureSurfaceInfo {
            id: format!("display:{index}"),
            name: format!("Display {} ({}x{})", index + 1, size.0, size.1),
            kind: CaptureSurface::Monitor,
            width: size.0,
            height: size.1,
        });
    }
    Ok(surfaces)
}

fn list_windows() -> Vec<CaptureSurfaceInfo> {
    let mut handles: Vec<HWND> = Vec::new();
    #[allow(clippy::cast_possible_truncation)]
    let lparam = LPARAM((&raw mut handles) as isize);
    // SAFETY: `handles` outlives the call; the callback only pushes into it.
    if let Err(error) = unsafe { EnumWindows(Some(collect_window), lparam) } {
        tracing::debug!(%error, "EnumWindows stopped early");
    }
    handles
        .into_iter()
        .filter_map(window_surface)
        .take(200)
        .collect()
}

fn window_surface(hwnd: HWND) -> Option<CaptureSurfaceInfo> {
    // SAFETY: `hwnd` came from EnumWindows and is still a live top-level window.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if style & WS_CHILD.0 != 0 || ex_style & WS_EX_TOOLWINDOW.0 != 0 {
            return None;
        }
    }
    let title = window_title(hwnd)?;
    let (width, height) = window_bounds(hwnd)?;
    if width == 0 || height == 0 {
        return None;
    }
    Some(CaptureSurfaceInfo {
        id: format!("window:{:x}", hwnd.0 as usize),
        name: title,
        kind: CaptureSurface::Window,
        width,
        height,
    })
}

fn window_title(hwnd: HWND) -> Option<String> {
    // SAFETY: `hwnd` is live; the length query takes no buffer.
    let length = unsafe { GetWindowTextLengthW(hwnd) };
    if length <= 0 {
        return None;
    }
    let mut buffer = vec![0_u16; length as usize + 1];
    // SAFETY: `buffer` is writable for its whole length.
    let written = unsafe { GetWindowTextW(hwnd, &mut buffer) };
    if written <= 0 {
        return None;
    }
    let title = String::from_utf16_lossy(&buffer[..written as usize]);
    let title = title.trim();
    if title.is_empty() {
        return None;
    }
    Some(title.to_owned())
}

fn window_bounds(hwnd: HWND) -> Option<(u32, u32)> {
    let mut rect = RECT::default();
    let mut cloaked = 0_u32;
    // SAFETY: both out-parameters are sized exactly as the attribute requires.
    let cloak_result = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&raw mut cloaked).cast(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    if cloak_result.is_ok() && cloaked != 0 {
        return None;
    }
    // SAFETY: `rect` is a valid RECT out-parameter.
    let bounds_result = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&raw mut rect).cast(),
            std::mem::size_of::<RECT>() as u32,
        )
    };
    if bounds_result.is_err() {
        // SAFETY: `rect` is a valid RECT out-parameter.
        unsafe { GetWindowRect(hwnd, &mut rect) }.ok()?;
    }
    let width = (rect.right - rect.left).max(0) as u32;
    let height = (rect.bottom - rect.top).max(0) as u32;
    Some((width, height))
}

unsafe extern "system" fn collect_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    // SAFETY: `lparam` is the `&mut Vec<HWND>` passed to EnumWindows for the duration of the call.
    let handles = unsafe { &mut *(lparam.0 as *mut Vec<HWND>) };
    handles.push(hwnd);
    BOOL(1)
}
