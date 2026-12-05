//! Keeps the recorder's floating HUD out of the recording.
//!
//! `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` makes a window invisible to Windows
//! Graphics Capture while it stays visible on the physical screen. The Rune shell owns the HUD
//! window; it calls [`exclude_window_from_capture`] once after creating it. The call is best-effort:
//! on builds older than Windows 10 2004 (or inside some remote sessions) it fails, and the caller
//! keeps recording with the HUD visible rather than aborting the take.

use crate::CaptureError;
use windows::Win32::Foundation::HWND;
use windows::Win32::UI::WindowsAndMessaging::{SetWindowDisplayAffinity, WDA_EXCLUDEFROMCAPTURE};

/// Marks an existing top-level window as invisible to capture APIs.
///
/// # Errors
///
/// Returns a user-readable error when Windows refuses the affinity (the take can continue with the
/// HUD visible).
pub fn exclude_window_from_capture(window_handle: isize) -> Result<(), CaptureError> {
    if window_handle == 0 {
        return Err(CaptureError::Start {
            message: "the recording HUD has no window to exclude from capture.".to_owned(),
        });
    }
    let hwnd = HWND(window_handle as *mut core::ffi::c_void);
    // SAFETY: the caller passes the handle of a live window it owns.
    unsafe { SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE) }.map_err(|error| {
        tracing::warn!(%error, "HUD capture exclusion is unavailable");
        CaptureError::Start {
            message: format!(
                "this Windows version cannot hide the recording HUD from the capture ({error}); \
                 the HUD will appear in the video. Update to Windows 10 2004 or newer."
            ),
        }
    })
}
