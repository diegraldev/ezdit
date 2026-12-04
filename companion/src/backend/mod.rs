//! Input backends.
//!
//! * Windows, macOS and X11: `rdev` (global absolute cursor position).
//! * Linux Wayland: raw evdev, because compositors do not expose a global
//!   pointer position to normal clients. We get relative deltas; the PWA fuses
//!   them with cursor positions detected in the captured frames.

#[cfg(target_os = "linux")]
pub mod evdev_backend;
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub mod rdev_backend;

use std::sync::Arc;

use crate::hub::Hub;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub enum Backend {
    Evdev,
    Rdev,
}

impl Backend {
    pub fn label(self) -> &'static str {
        match self {
            Backend::Evdev => "evdev (relative)",
            Backend::Rdev => "rdev (absolute)",
        }
    }

    pub fn absolute(self) -> bool {
        self == Backend::Rdev
    }

    pub fn relative(self) -> bool {
        true
    }
}

#[cfg(target_os = "linux")]
pub fn is_wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
        || std::env::var("XDG_SESSION_TYPE")
            .map(|value| value.eq_ignore_ascii_case("wayland"))
            .unwrap_or(false)
}

pub fn platform_name() -> &'static str {
    #[cfg(target_os = "linux")]
    {
        if is_wayland() {
            "linux-wayland"
        } else {
            "linux-x11"
        }
    }
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        "unknown"
    }
}

pub fn spawn(hub: Arc<Hub>) -> Result<Backend, String> {
    #[cfg(target_os = "linux")]
    {
        let forced = std::env::var("EZDIT_COMPANION_BACKEND").unwrap_or_default();
        let use_evdev = forced == "evdev" || (forced != "rdev" && is_wayland());
        if use_evdev {
            match evdev_backend::spawn(hub.clone()) {
                Ok(()) => return Ok(Backend::Evdev),
                Err(error) => {
                    eprintln!("warning: evdev backend unavailable: {error}");
                    eprintln!("         falling back to X11/rdev; global input will be incomplete on Wayland.");
                }
            }
        }
    }
    rdev_backend::spawn(hub)?;
    Ok(Backend::Rdev)
}

/// A gentle hint for compositor-specific extras (currently only KDE/KWin).
pub fn desktop_hint() -> Option<&'static str> {
    #[cfg(target_os = "linux")]
    {
        let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
        let kde_session = std::env::var_os("KDE_FULL_SESSION").is_some();
        if kde_session || desktop.to_ascii_uppercase().contains("KDE") {
            return Some(
                "KDE/KWin detected: absolute cursor via the KWin scripting API is documented in docs/COMPANION.md. \
                 The PWA will fuse relative deltas with cursor vision.",
            );
        }
    }
    None
}

/// Permission guidance shared by the terminal and the panel's error tooltip.
pub fn permission_hint() -> &'static str {
    #[cfg(target_os = "linux")]
    {
        "Linux: your user must be able to read /dev/input/event*.\n\
         Run `sudo usermod -aG input $USER`, then log out and back in.\n\
         On Wayland this is the only way to observe clicks in other apps."
    }
    #[cfg(target_os = "macos")]
    {
        "macOS: grant Accessibility permission in System Settings →\n\
         Privacy & Security → Accessibility, then restart the companion."
    }
    #[cfg(target_os = "windows")]
    {
        "Windows: no extra permission is required."
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        "This platform has no supported input backend."
    }
}
