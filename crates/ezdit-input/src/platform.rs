//! Platform detection and the permission guidance shown next to a capture error.
//!
//! Linux splits between X11, where `rdev` reads the X RECORD extension, and Wayland, where the
//! compositor exposes no global pointer, so we read `/dev/input` directly.

/// The operating system family this build targets.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TargetOs {
    /// Linux.
    Linux,
    /// Windows.
    Windows,
    /// macOS.
    MacOs,
    /// Anything else.
    Other,
}

/// The current target operating system, resolved at compile time.
pub const CURRENT_OS: TargetOs = if cfg!(target_os = "linux") {
    TargetOs::Linux
} else if cfg!(target_os = "windows") {
    TargetOs::Windows
} else if cfg!(target_os = "macos") {
    TargetOs::MacOs
} else {
    TargetOs::Other
};

/// The input surface this session exposes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Platform {
    /// Linux under X11.
    LinuxX11,
    /// Linux under Wayland.
    LinuxWayland,
    /// Windows.
    Windows,
    /// macOS.
    MacOs,
    /// No supported surface.
    Unknown,
}

impl Platform {
    /// Detects the surface of the running session from its environment.
    #[must_use]
    pub fn current() -> Self {
        if CURRENT_OS == TargetOs::Other {
            return Self::Unknown;
        }
        let wayland = std::env::var("WAYLAND_DISPLAY").ok();
        let session = std::env::var("XDG_SESSION_TYPE").ok();
        platform_from(wayland.as_deref(), session.as_deref(), CURRENT_OS)
    }

    /// A stable identifier, used in logs and settings.
    #[must_use]
    pub const fn name(self) -> &'static str {
        match self {
            Self::LinuxX11 => "linux-x11",
            Self::LinuxWayland => "linux-wayland",
            Self::Windows => "windows",
            Self::MacOs => "macos",
            Self::Unknown => "unknown",
        }
    }

    /// Returns `true` when raw evdev is the preferred backend.
    #[must_use]
    pub const fn uses_evdev(self) -> bool {
        matches!(self, Self::LinuxWayland)
    }

    /// Returns `true` when `rdev` can be used directly.
    #[must_use]
    pub const fn uses_rdev(self) -> bool {
        matches!(self, Self::LinuxX11 | Self::Windows | Self::MacOs)
    }
}

/// Pure platform decision shared by detection and its tests.
///
/// `wayland_display` is `WAYLAND_DISPLAY`, `session_type` is `XDG_SESSION_TYPE` and `os` is the
/// compile-time target. The function never reads the environment, so tests are deterministic.
#[must_use]
pub fn platform_from(
    wayland_display: Option<&str>,
    session_type: Option<&str>,
    os: TargetOs,
) -> Platform {
    match os {
        TargetOs::Linux => {
            let wayland = wayland_display.is_some_and(|value| !value.is_empty())
                || session_type.is_some_and(|value| value.eq_ignore_ascii_case("wayland"));
            if wayland {
                Platform::LinuxWayland
            } else {
                Platform::LinuxX11
            }
        }
        TargetOs::Windows => Platform::Windows,
        TargetOs::MacOs => Platform::MacOs,
        TargetOs::Other => Platform::Unknown,
    }
}

/// Returns `true` when the current Linux session is Wayland.
#[must_use]
pub fn is_wayland() -> bool {
    Platform::current() == Platform::LinuxWayland
}

/// A stable platform identifier, used in logs and settings.
#[must_use]
pub fn platform_name() -> &'static str {
    Platform::current().name()
}

/// A one-sentence hint for compositor-specific extras.
#[must_use]
pub fn desktop_hint() -> Option<&'static str> {
    #[cfg(target_os = "linux")]
    {
        if Platform::current() == Platform::LinuxWayland {
            let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default();
            if std::env::var_os("KDE_FULL_SESSION").is_some()
                || desktop.to_ascii_uppercase().contains("KDE")
            {
                return Some(
                    "KDE/KWin is running: global pointers stay relative, so ezdit fuses deltas with the cursor it sees in the captured frames.",
                );
            }
        }
    }
    None
}

/// A one-sentence reminder of the permission the current platform needs.
#[must_use]
pub fn permission_hint() -> &'static str {
    match CURRENT_OS {
        TargetOs::Linux => {
            "Reading /dev/input needs the input group: run `sudo usermod -aG input $USER`, then log out and back in."
        }
        TargetOs::MacOs => {
            "macOS captures keystrokes only after System Settings → Privacy & Security → Accessibility and Input Monitoring both list ezdit."
        }
        TargetOs::Windows => "Windows needs no extra permission for global input capture.",
        TargetOs::Other => "This platform has no global input backend.",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_linux_sessions() {
        assert_eq!(
            platform_from(None, None, TargetOs::Linux),
            Platform::LinuxX11
        );
        assert_eq!(
            platform_from(Some("wayland-0"), None, TargetOs::Linux),
            Platform::LinuxWayland
        );
        assert_eq!(
            platform_from(None, Some("Wayland"), TargetOs::Linux),
            Platform::LinuxWayland
        );
        assert_eq!(
            platform_from(Some(""), Some("x11"), TargetOs::Linux),
            Platform::LinuxX11
        );
    }

    #[test]
    fn non_linux_platforms_ignore_session_signals() {
        assert_eq!(
            platform_from(Some("wayland-0"), Some("wayland"), TargetOs::Windows),
            Platform::Windows
        );
        assert_eq!(
            platform_from(Some("wayland-0"), Some("wayland"), TargetOs::MacOs),
            Platform::MacOs
        );
        assert_eq!(
            platform_from(Some("wayland-0"), Some("wayland"), TargetOs::Other),
            Platform::Unknown
        );
    }

    #[test]
    fn backend_selection_matches_platform() {
        assert!(Platform::LinuxWayland.uses_evdev());
        assert!(!Platform::LinuxWayland.uses_rdev());
        assert!(Platform::LinuxX11.uses_rdev());
        assert!(Platform::Windows.uses_rdev());
        assert!(Platform::MacOs.uses_rdev());
        assert!(!Platform::Unknown.uses_rdev());
        assert!(!Platform::Unknown.uses_evdev());
    }
}
