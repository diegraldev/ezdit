//! A tiny always-on-top recording HUD that is invisible to Windows Graphics
//! Capture.
//!
//! `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` (Windows 10 2004+)
//! removes the window from every WGC capture of the monitor, which is how the
//! real recorder will keep its own controls out of the recording. The spike
//! shows the HUD, checks that the call succeeded and keeps the window alive on
//! its own thread with a plain message loop.

use std::sync::mpsc::sync_channel;
use std::thread::JoinHandle;

use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    BeginPaint, CreateSolidBrush, DEFAULT_GUI_FONT, DeleteObject, EndPaint, FillRect,
    GetStockObject, HDC, PAINTSTRUCT, SelectObject, SetBkMode, SetTextColor, TRANSPARENT, TextOutW,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetMessageW,
    GetSystemMetrics, HMENU, LWA_ALPHA, MSG, PostQuitMessage, RegisterClassW, SM_CXSCREEN,
    SW_SHOWNOACTIVATE, SetLayeredWindowAttributes, SetWindowDisplayAffinity, ShowWindow,
    TranslateMessage, WDA_EXCLUDEFROMCAPTURE, WM_CLOSE, WM_DESTROY, WM_PAINT, WNDCLASSW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOPMOST, WS_POPUP, WS_VISIBLE,
};
use windows::core::w;

use crate::{Result, SpikeError};

const HUD_WIDTH: i32 = 360;
const HUD_HEIGHT: i32 = 48;
const HUD_MARGIN: i32 = 24;

/// A live HUD window; dropping it closes the window.
pub struct Hud {
    hwnd: isize,
    thread: Option<JoinHandle<()>>,
}

impl Hud {
    /// Open the HUD and wait until its window exists and is excluded from capture.
    pub fn spawn(label: &str) -> Result<Self> {
        let (ready_tx, ready_rx) = sync_channel(1);
        let label = label.to_owned();
        let thread = std::thread::Builder::new()
            .name("s2w-hud".into())
            .spawn(move || run_hud(&label, ready_tx))
            .map_err(|error| SpikeError::io("start", "HUD thread", error))?;
        match ready_rx.recv() {
            Ok(Ok(hwnd)) => Ok(Self {
                hwnd,
                thread: Some(thread),
            }),
            Ok(Err(error)) => Err(error),
            Err(_) => Err(SpikeError::Unavailable(
                "The HUD thread stopped before its window was ready.".to_owned(),
            )),
        }
    }

    /// Ask the HUD window to close and wait for its thread.
    pub fn close(self) {
        drop(self);
    }
}

impl Drop for Hud {
    fn drop(&mut self) {
        // The HUD is best-effort: closing it must not fail a recording. Posting
        // WM_CLOSE lets the owning message loop destroy the window and exit.
        if self.hwnd != 0 {
            // SAFETY: `hwnd` came from `CreateWindowExW` in `run_hud` and is only
            // used for `WM_CLOSE`, which the owning thread handles.
            let posted = unsafe {
                windows::Win32::UI::WindowsAndMessaging::PostMessageW(
                    Some(HWND(self.hwnd as *mut core::ffi::c_void)),
                    WM_CLOSE,
                    WPARAM(0),
                    LPARAM(0),
                )
            };
            if let Err(error) = posted {
                tracing::warn!("HUD close message failed: {error}");
            }
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn run_hud(label: &str, ready: std::sync::mpsc::SyncSender<Result<isize>>) {
    match create_window(label) {
        Ok(hwnd) => {
            let _ = ready.send(Ok(hwnd.0 as isize));
            message_loop(hwnd);
        }
        Err(error) => {
            let _ = ready.send(Err(error));
        }
    }
}

fn message_loop(hwnd: HWND) {
    let mut message = MSG::default();
    // SAFETY: `hwnd` belongs to this thread; the loop runs until WM_QUIT.
    while unsafe { GetMessageW(&mut message, None, 0, 0) }.as_bool() {
        // SAFETY: `message` was filled by GetMessageW for this thread.
        unsafe {
            let _ = TranslateMessage(&message);
            DispatchMessageW(&message);
        }
    }
    let _ = hwnd;
}

fn create_window(label: &str) -> Result<HWND> {
    let instance = unsafe {
        // SAFETY: no module handle argument means "this executable", which is valid.
        GetModuleHandleW(None).map_err(|error| SpikeError::win("GetModuleHandleW", error))?
    };
    let class = WNDCLASSW {
        style: windows::Win32::UI::WindowsAndMessaging::CS_HREDRAW
            | windows::Win32::UI::WindowsAndMessaging::CS_VREDRAW,
        lpfnWndProc: Some(window_proc),
        hInstance: instance.into(),
        lpszClassName: w!("ezdit-s2w-hud"),
        ..Default::default()
    };
    // SAFETY: `class` is fully initialised and the class name lives for the process.
    unsafe { RegisterClassW(&class) };
    let title = windows::core::HSTRING::from(label);
    let screen_width = unsafe {
        // SAFETY: the constant is valid; no pointers involved.
        GetSystemMetrics(SM_CXSCREEN)
    };
    let x = (screen_width - HUD_WIDTH - HUD_MARGIN).max(0);
    let y = HUD_MARGIN;
    let hwnd = unsafe {
        // SAFETY: the class was just registered; all handles are process-owned.
        CreateWindowExW(
            WS_EX_TOPMOST | WS_EX_LAYERED | WS_EX_NOACTIVATE,
            w!("ezdit-s2w-hud"),
            &title,
            WS_POPUP | WS_VISIBLE,
            x,
            y,
            HUD_WIDTH,
            HUD_HEIGHT,
            None,
            Option::<HMENU>::None,
            Some(instance.into()),
            None,
        )
    }
    .map_err(|error| SpikeError::win("CreateWindowExW", error))?;

    // The point of the spike: this window must never appear in the capture.
    // SAFETY: `hwnd` is a live window owned by this thread.
    unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) }.map_err(|error| {
        SpikeError::win("SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)", error)
    })?;
    // SAFETY: `hwnd` is live; the layered attribute makes the 92% alpha apply.
    unsafe { SetLayeredWindowAttributes(hwnd, COLORREF(0), 236, LWA_ALPHA) }
        .map_err(|error| SpikeError::win("SetLayeredWindowAttributes", error))?;
    // SAFETY: `hwnd` is live.
    unsafe {
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
    };
    // SAFETY: `hwnd` is live and painted by its own message loop.
    unsafe {
        let _ = windows::Win32::Graphics::Gdi::InvalidateRect(Some(hwnd), None, true);
    }
    tracing::info!("HUD window created and marked WDA_EXCLUDEFROMCAPTURE");
    Ok(hwnd)
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match message {
        WM_PAINT => {
            // SAFETY: standard WM_PAINT handling; the paint struct is stack-owned.
            unsafe {
                let mut paint = PAINTSTRUCT::default();
                let dc = BeginPaint(hwnd, &mut paint);
                paint_hud(dc);
                let _ = EndPaint(hwnd, &paint);
            }
            LRESULT(0)
        }
        WM_CLOSE => {
            // SAFETY: `hwnd` is live; DestroyWindow triggers WM_DESTROY.
            let _ = unsafe { DestroyWindow(hwnd) };
            LRESULT(0)
        }
        WM_DESTROY => {
            // SAFETY: ends the message loop on this thread.
            unsafe { PostQuitMessage(0) };
            LRESULT(0)
        }
        _ => {
            // SAFETY: pass unhandled messages to the default window procedure.
            unsafe { DefWindowProcW(hwnd, message, wparam, lparam) }
        }
    }
}

unsafe fn paint_hud(dc: HDC) {
    let area = windows::Win32::Foundation::RECT {
        left: 0,
        top: 0,
        right: HUD_WIDTH,
        bottom: HUD_HEIGHT,
    };
    // SAFETY: brushes are created and deleted inside this function; `dc` is a
    // valid paint device context from BeginPaint.
    unsafe {
        let background = CreateSolidBrush(COLORREF(0x0020_2020));
        let _ = FillRect(dc, &area, background);
        let _ = DeleteObject(background.into());
        let dot = windows::Win32::Foundation::RECT {
            left: 16,
            top: 17,
            right: 30,
            bottom: 31,
        };
        let red = CreateSolidBrush(COLORREF(0x0000_20E8));
        let _ = FillRect(dc, &dot, red);
        let _ = DeleteObject(red.into());
        let font = GetStockObject(DEFAULT_GUI_FONT);
        let previous = SelectObject(dc, font);
        let _ = SetBkMode(dc, TRANSPARENT);
        let _ = SetTextColor(dc, COLORREF(0x00F0_F0F0));
        let text: Vec<u16> = "REC  ·  HUD excluded from capture".encode_utf16().collect();
        let _ = TextOutW(dc, 40, 16, &text);
        let _ = SelectObject(dc, previous);
    }
}

/// The HUD's fixed label width, exposed so the README can describe it.
pub const HUD_SIZE: (i32, i32) = (HUD_WIDTH, HUD_HEIGHT);
