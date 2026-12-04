//! Mapping platform capture, device and storage failures to actionable recorder errors.
//!
//! Every message names the fix ("allow capture", "pick another device") instead of exposing an OS
//! error code, matching the TypeScript recorder's promise that a failed take never just says
//! "unknown error".

use crate::CaptureError;

use crate::state::TransitionError;

/// Stable machine-readable error codes kept for telemetry and diagnostics.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RecorderErrorCode {
    /// The platform cannot record at all.
    Unsupported,
    /// A screen, camera or microphone permission was refused.
    PermissionDenied,
    /// No screen, window or device was available.
    NoSource,
    /// Another app owns the device.
    DeviceBusy,
    /// Capture started but failed.
    CaptureFailed,
    /// The take could not be written.
    StorageFailed,
    /// The user cancelled.
    Cancelled,
    /// Anything the platform could not classify.
    Unknown,
}

/// The high-level reason a capture attempt failed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CaptureFailure {
    /// Screen capture was blocked or the picker was dismissed.
    PermissionDenied,
    /// No monitor, window or device matches the request.
    NoSource,
    /// The source is held by another application.
    DeviceBusy,
    /// The platform or session type has no capture backend.
    Unsupported,
    /// The destination file could not be written.
    StorageFailed,
}

impl CaptureFailure {
    /// Returns the stable code for this failure.
    #[must_use]
    pub fn code(self) -> RecorderErrorCode {
        match self {
            Self::PermissionDenied => RecorderErrorCode::PermissionDenied,
            Self::NoSource => RecorderErrorCode::NoSource,
            Self::DeviceBusy => RecorderErrorCode::DeviceBusy,
            Self::Unsupported => RecorderErrorCode::Unsupported,
            Self::StorageFailed => RecorderErrorCode::StorageFailed,
        }
    }
}

/// Builds the user-facing error for a failed capture attempt.
#[must_use]
pub fn describe_capture_failure(failure: CaptureFailure, detail: Option<&str>) -> CaptureError {
    let detail = detail.map(str::trim).filter(|text| !text.is_empty());
    match failure {
        CaptureFailure::PermissionDenied => CaptureError::Permission {
            message: "screen recording was blocked. Allow screen recording for ezdit in System Settings, then start the take again.".to_owned(),
        },
        CaptureFailure::NoSource => CaptureError::SurfaceGone,
        CaptureFailure::DeviceBusy => CaptureError::Start {
            message: "the capture source is busy in another app. Close it and try again.".to_owned(),
        },
        CaptureFailure::Unsupported => CaptureError::Start {
            message: "this session type does not expose a screen capture API. Log in to a desktop session, or record from the built-in screen picker.".to_owned(),
        },
        CaptureFailure::StorageFailed => CaptureError::Write {
            message: detail.map_or_else(
                || "the recording folder is not writable. Choose another library folder.".to_owned(),
                |text| text.to_owned(),
            ),
        },
    }
}

/// The message shown when a camera or microphone cannot be opened.
///
/// `kind` is `"camera"` or `"microphone"`; `detail` is whatever the platform reported. The result
/// is used as a recording warning (the rest of the take keeps recording), never as the error that
/// discards the screen recording.
#[must_use]
pub fn device_error_message(kind: &str, detail: &str) -> String {
    let lower = detail.to_ascii_lowercase();
    if lower.contains("permission")
        || lower.contains("denied")
        || lower.contains("not authorized")
        || lower.contains("access")
    {
        return format!(
            "The {kind} is blocked. Allow access for ezdit in System Settings and try again."
        );
    }
    if lower.contains("not found")
        || lower.contains("notfound")
        || lower.contains("no device")
        || lower.contains("unavailable")
    {
        return format!("No {kind} was found. Pick another device or turn it off.");
    }
    if lower.contains("busy") || lower.contains("in use") {
        return format!("The {kind} is in use by another app.");
    }
    let detail = detail.trim();
    if detail.is_empty() {
        format!("The {kind} could not be started.")
    } else {
        format!("The {kind} could not be started: {detail}")
    }
}

/// The warning shown when the take's scratch folder cannot keep up.
#[must_use]
pub fn storage_error_message(detail: Option<&str>) -> String {
    match detail.map(str::trim).filter(|text| !text.is_empty()) {
        Some(detail) => format!(
            "The recording folder is full or unavailable ({detail}). Free some space; the take keeps recording in memory."
        ),
        None => "The recording folder is full or unavailable. Free some space; the take keeps recording in memory."
            .to_owned(),
    }
}

/// The warning shown when storage falls behind the encoder.
#[must_use]
pub(crate) fn backlog_warning() -> String {
    "Writing the recording is falling behind; the take continues but stop soon if the disk is full."
        .to_owned()
}

/// The error returned when the take produced no usable screen file.
#[must_use]
pub fn missing_screen_error() -> CaptureError {
    CaptureError::Start {
        message:
            "The screen recording was empty. Check that the screen stayed shared and try again."
                .to_owned(),
    }
}

/// The error returned when the user cancels.
#[must_use]
pub fn cancelled_error() -> CaptureError {
    CaptureError::Cancelled
}

/// Maps an illegal phase transition to a user-readable error.
#[must_use]
pub(crate) fn transition_error(error: TransitionError) -> CaptureError {
    CaptureError::State {
        message: format!(
            "the recorder is in the wrong state ({:?} → {:?}).",
            error.from, error.to
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::RecorderPhase;

    #[test]
    fn permission_errors_name_the_fix() {
        let error = describe_capture_failure(CaptureFailure::PermissionDenied, None);
        assert!(matches!(error, CaptureError::Permission { .. }));
        assert!(error.to_string().contains("Allow"));
        assert_eq!(
            CaptureFailure::PermissionDenied.code(),
            RecorderErrorCode::PermissionDenied
        );
    }

    #[test]
    fn failed_storage_keeps_the_platform_detail() {
        let error = describe_capture_failure(CaptureFailure::StorageFailed, Some("disk full"));
        assert!(error.to_string().contains("disk full"));
    }

    #[test]
    fn device_messages_classify_common_failures() {
        assert!(device_error_message("camera", "Permission denied").contains("blocked"));
        assert!(device_error_message("microphone", "DeviceNotFound").contains("No microphone"));
        assert!(device_error_message("camera", "device busy").contains("in use"));
        assert!(device_error_message("camera", "boom").contains("boom"));
        assert_eq!(
            device_error_message("camera", ""),
            "The camera could not be started."
        );
    }

    #[test]
    fn storage_warning_mentions_memory_fallback() {
        assert!(storage_error_message(None).contains("memory"));
        assert!(storage_error_message(Some("quota")).contains("quota"));
    }

    #[test]
    fn transition_errors_are_readable() {
        let error = assert_transition_error();
        assert!(error.to_string().contains("wrong state"));
        assert_eq!(error.to_string().split(" → ").count(), 2);
    }

    fn assert_transition_error() -> CaptureError {
        transition_error(TransitionError {
            from: RecorderPhase::Idle,
            to: RecorderPhase::Stopping,
        })
    }
}
