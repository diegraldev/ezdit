//! Global mouse and keyboard capture, plus permission probes.
//!
//! The former desktop companion moves into the app: `rdev` on Windows, macOS and X11, `evdev` on
//! Wayland. Hooks are active only during a recording session and stamp events on the same
//! monotonic clock as capture.

#![deny(unsafe_code)]

pub mod backend;
pub mod keys;
pub mod permissions;
pub mod platform;
pub mod session;

use std::time::Instant;

use ezdit_core::{CursorShape, KeyModifiers, MouseButton};
use serde::{Deserialize, Serialize};
use thiserror::Error;

pub use session::InputSession;

/// One global input event.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum InputEvent {
    /// Absolute pointer position in virtual-desktop pixels.
    MoveAbs { t: f64, x: f64, y: f64 },
    /// Relative pointer movement.
    MoveRel { t: f64, dx: f64, dy: f64 },
    /// Button pressed.
    Down { t: f64, button: MouseButton },
    /// Button released.
    Up { t: f64, button: MouseButton },
    /// Key pressed or released.
    Key {
        t: f64,
        key: String,
        code: String,
        modifiers: KeyModifiers,
        down: bool,
    },
    /// Wheel movement.
    Wheel { t: f64, dx: f64, dy: f64 },
    /// Cursor shape changed.
    Cursor { t: f64, shape: CursorShape },
}

impl InputEvent {
    /// Returns the event timestamp in seconds.
    #[must_use]
    pub fn time(&self) -> f64 {
        match self {
            Self::MoveAbs { t, .. }
            | Self::MoveRel { t, .. }
            | Self::Down { t, .. }
            | Self::Up { t, .. }
            | Self::Key { t, .. }
            | Self::Wheel { t, .. }
            | Self::Cursor { t, .. } => *t,
        }
    }
}

/// A permission global input capture can need.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PermissionKind {
    /// macOS Accessibility.
    Accessibility,
    /// macOS Input Monitoring.
    InputMonitoring,
    /// Linux membership in the `input` group.
    InputGroup,
    /// Wayland Remote Desktop portal.
    RemoteDesktop,
}

impl PermissionKind {
    /// The shortest path to grant this permission, in one sentence.
    #[must_use]
    pub const fn fix(self) -> &'static str {
        match self {
            Self::Accessibility => {
                "Open System Settings → Privacy & Security → Accessibility, enable ezdit, then restart it."
            }
            Self::InputMonitoring => {
                "Open System Settings → Privacy & Security → Input Monitoring, enable ezdit, then restart it."
            }
            Self::InputGroup => "Run `sudo usermod -aG input $USER`, then log out and back in.",
            Self::RemoteDesktop => {
                "Approve the Remote Desktop request in the system dialog when it appears."
            }
        }
    }
}

/// Current state of a permission.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "state", content = "message", rename_all = "camelCase")]
pub enum PermissionStatus {
    /// Granted.
    Granted,
    /// Denied and can be re-requested.
    Denied,
    /// Not asked yet.
    NotAsked,
    /// The platform cannot grant it; the message explains the fix.
    Unsupported(String),
}

/// Probes the permissions global input needs on this platform.
#[must_use]
pub fn probe_permissions() -> Vec<(PermissionKind, PermissionStatus)> {
    permissions::probe()
}

/// Returns the platform input backend, if one is available.
#[must_use]
pub fn platform_backend() -> Option<Box<dyn InputBackend>> {
    backend::platform_backend()
}

/// Receives global input events on the recorder thread.
pub type InputSink = Box<dyn FnMut(InputEvent) + Send>;

/// The platform seam for global input.
pub trait InputBackend: Send {
    /// Starts the hooks; each event is delivered through `sink`.
    ///
    /// Timestamps are seconds since `origin`. Callers share one origin with the frame clock so
    /// input and video line up.
    fn start_at(&mut self, origin: Instant, sink: InputSink) -> Result<(), InputError>;

    /// Starts the hooks with `origin` set to now.
    fn start(&mut self, sink: InputSink) -> Result<(), InputError> {
        self.start_at(Instant::now(), sink)
    }

    /// Stops the hooks and releases them.
    fn stop(&mut self) -> Result<(), InputError>;

    /// Returns the permission state for this backend.
    fn permissions(&self) -> Vec<(PermissionKind, PermissionStatus)>;

    /// The instant timestamps are measured from, available after `start_at`.
    fn origin(&self) -> Option<Instant>;
}

/// Input capture errors.
#[derive(Debug, Error)]
pub enum InputError {
    /// A permission is missing.
    #[error("Permission needed: {message}")]
    Permission {
        /// The permission and the shortest path to grant it.
        message: String,
    },

    /// The platform hook could not be installed.
    #[error("Could not monitor keyboard and mouse input: {message}")]
    Hook {
        /// Underlying reason.
        message: String,
    },

    /// The backend is not supported on this session type.
    #[error("{message}")]
    Unsupported {
        /// One actionable sentence.
        message: String,
    },

    /// A session already holds the hooks.
    #[error("Global input capture is already running.")]
    AlreadyRunning,
}

/// Maps a platform key code to the canonical label used by keystroke chips.
#[must_use]
pub fn key_label(code: &str) -> String {
    match code {
        "KeyA" => "A".to_owned(),
        "Return" | "Enter" => "Enter".to_owned(),
        "Escape" => "Esc".to_owned(),
        "Space" => "Space".to_owned(),
        "Tab" => "Tab".to_owned(),
        "Backspace" => "Backspace".to_owned(),
        "ShiftLeft" | "ShiftRight" => "Shift".to_owned(),
        "ControlLeft" | "ControlRight" => "Ctrl".to_owned(),
        "AltLeft" | "AltRight" => "Alt".to_owned(),
        "MetaLeft" | "MetaRight" => "Meta".to_owned(),
        other => other.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn modifier_codes_use_display_labels() {
        assert_eq!(key_label("ControlLeft"), "Ctrl");
        assert_eq!(key_label("KeyA"), "A");
        assert_eq!(key_label("F13"), "F13");
    }

    #[test]
    fn events_report_their_time() {
        let event = InputEvent::Wheel {
            t: 2.5,
            dx: 0.0,
            dy: 1.0,
        };
        assert_eq!(event.time(), 2.5);
    }

    #[test]
    fn every_permission_has_a_one_sentence_fix() {
        for kind in [
            PermissionKind::Accessibility,
            PermissionKind::InputMonitoring,
            PermissionKind::InputGroup,
            PermissionKind::RemoteDesktop,
        ] {
            let fix = kind.fix();
            assert!(!fix.is_empty());
            assert!(fix.ends_with('.'), "fix must be one sentence: {fix}");
        }
    }
}
