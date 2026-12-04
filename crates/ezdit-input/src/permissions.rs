//! Permission probes for global input.
//!
//! Each probe checks the real capability the backend needs: AX trust on macOS, a readable
//! `/dev/input/event*` node on Linux. A denied probe always has a one-sentence fix through
//! [`PermissionKind::fix`].

use crate::{PermissionKind, PermissionStatus};

/// Probes every permission the current platform's backend can need.
#[must_use]
pub fn probe() -> Vec<(PermissionKind, PermissionStatus)> {
    #[cfg(target_os = "linux")]
    {
        vec![(PermissionKind::InputGroup, linux_input_group())]
    }
    #[cfg(target_os = "macos")]
    {
        vec![
            (
                PermissionKind::Accessibility,
                granted_if(macos::accessibility_granted()),
            ),
            (
                PermissionKind::InputMonitoring,
                granted_if(macos::input_monitoring_granted()),
            ),
        ]
    }
    #[cfg(target_os = "windows")]
    {
        Vec::new()
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos", target_os = "windows")))]
    {
        vec![(
            PermissionKind::InputGroup,
            PermissionStatus::Unsupported("This platform has no global input backend.".to_owned()),
        )]
    }
}

#[cfg(target_os = "macos")]
fn granted_if(granted: bool) -> PermissionStatus {
    if granted {
        PermissionStatus::Granted
    } else {
        PermissionStatus::Denied
    }
}

#[cfg(target_os = "linux")]
fn linux_input_group() -> PermissionStatus {
    let directory = std::path::Path::new("/dev/input");
    let entries = match std::fs::read_dir(directory) {
        Ok(entries) => entries,
        Err(_) => {
            return PermissionStatus::Unsupported(
                "No /dev/input directory exists, so this kernel does not expose evdev devices."
                    .to_owned(),
            );
        }
    };

    let mut found_device = false;
    for entry in entries.flatten() {
        let name = entry.file_name();
        if !name.to_string_lossy().starts_with("event") {
            continue;
        }
        found_device = true;
        if std::fs::File::open(entry.path()).is_ok() {
            return PermissionStatus::Granted;
        }
    }

    if found_device {
        PermissionStatus::Denied
    } else {
        PermissionStatus::Unsupported(
            "No /dev/input/event* devices were found, so this machine cannot report global input."
                .to_owned(),
        )
    }
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)]
mod macos {
    //! Safe wrappers around the two macOS trust checks. These are the only FFI calls in the crate.

    #[link(name = "ApplicationServices", kind = "framework")]
    unsafe extern "C" {
        /// Returns a non-zero `Boolean` when this process may control the accessibility APIs.
        fn AXIsProcessTrusted() -> u8;
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        /// Returns a non-zero `bool` when this process may monitor input events.
        fn CGPreflightListenEventAccess() -> u8;
    }

    pub(super) fn accessibility_granted() -> bool {
        // SAFETY: `AXIsProcessTrusted` takes no arguments and only reads process trust state.
        unsafe { AXIsProcessTrusted() != 0 }
    }

    pub(super) fn input_monitoring_granted() -> bool {
        // SAFETY: `CGPreflightListenEventAccess` takes no arguments and only reads process trust.
        unsafe { CGPreflightListenEventAccess() != 0 }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn probes_are_well_formed() {
        let probes = probe();
        for (kind, status) in probes {
            if matches!(status, PermissionStatus::Denied) {
                assert!(!kind.fix().is_empty(), "a denied permission needs a fix");
            }
        }
    }

    #[test]
    fn linux_probe_never_panics() {
        #[cfg(target_os = "linux")]
        {
            let probes = probe();
            assert!(
                probes
                    .iter()
                    .any(|(kind, _)| *kind == PermissionKind::InputGroup)
            );
        }
    }
}
