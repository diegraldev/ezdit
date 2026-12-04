//! Input backends.
//!
//! * Windows, macOS and X11 use `rdev`, which reports absolute cursor positions.
//! * Wayland uses raw evdev, because compositors do not expose a global pointer to normal
//!   clients. Relative deltas are fused with the cursor detected in captured frames.

use crate::InputBackend;

#[cfg(target_os = "linux")]
pub mod evdev_backend;
#[cfg(any(target_os = "linux", target_os = "windows", target_os = "macos"))]
pub mod rdev_backend;
mod state;

/// Backend factories in preference order for the running session.
///
/// `EZDIT_INPUT_BACKEND=rdev|evdev` forces one first, matching the old companion override. The
/// second factory is the fallback when the preferred hook cannot start.
pub(crate) fn candidates() -> Vec<fn() -> Box<dyn InputBackend>> {
    #[allow(unused_mut)]
    let mut factories: Vec<fn() -> Box<dyn InputBackend>> = Vec::new();

    #[cfg(target_os = "linux")]
    {
        let forced = std::env::var("EZDIT_INPUT_BACKEND").unwrap_or_default();
        let prefer_evdev = forced == "evdev" || (forced != "rdev" && crate::platform::is_wayland());
        if prefer_evdev {
            factories.push(|| Box::new(evdev_backend::EvdevBackend::new()));
            factories.push(|| Box::new(rdev_backend::RdevBackend::new()));
        } else {
            factories.push(|| Box::new(rdev_backend::RdevBackend::new()));
            factories.push(|| Box::new(evdev_backend::EvdevBackend::new()));
        }
    }

    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        factories.push(|| Box::new(rdev_backend::RdevBackend::new()));
    }

    factories
}

/// Returns the preferred backend for the running platform, if one exists.
pub(crate) fn platform_backend() -> Option<Box<dyn InputBackend>> {
    candidates().into_iter().next().map(|factory| factory())
}
