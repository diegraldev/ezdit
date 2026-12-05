//! TCC permission probes with one-sentence fixes.
//!
//! macOS refuses screen, camera and microphone access silently: ScreenCaptureKit returns an empty
//! content list, AVFoundation returns black frames or silence. The recorder asks these probes before
//! a take so it can name the exact Settings pane instead of showing a generic failure.

use objc2_av_foundation::{
    AVAuthorizationStatus, AVCaptureDevice, AVMediaTypeAudio, AVMediaTypeVideo,
};
use objc2_core_graphics::{CGPreflightScreenCaptureAccess, CGRequestScreenCaptureAccess};
use objc2_foundation::NSProcessInfo;

/// The outcome of a TCC permission check.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Permission {
    /// Access is allowed.
    Granted,
    /// The user refused; only System Settings can change it.
    Denied,
    /// macOS has not asked yet; a capture call shows the prompt.
    NotDetermined,
    /// Parental controls or an MDM profile blocks access.
    Restricted,
}

impl Permission {
    /// True when capture may start without a prompt.
    #[must_use]
    pub fn is_granted(self) -> bool {
        self == Self::Granted
    }

    /// A one-sentence fix for a refused permission, or `None` when nothing is blocked.
    #[must_use]
    pub fn fix(self, what: &str, settings_pane: &str) -> Option<String> {
        match self {
            Self::Granted => None,
            Self::NotDetermined => Some(format!(
                "macOS has not asked for {what} access yet; start a take to show the prompt."
            )),
            Self::Denied => Some(format!(
                "macOS blocked {what}. Open System Settings > Privacy & Security > {settings_pane}, enable ezdit, then quit and reopen it."
            )),
            Self::Restricted => Some(format!(
                "{what} access is restricted by a policy on this Mac. Ask the administrator to allow it, or record without {what}."
            )),
        }
    }
}

impl From<AVAuthorizationStatus> for Permission {
    fn from(status: AVAuthorizationStatus) -> Self {
        if status == AVAuthorizationStatus::Authorized {
            Self::Granted
        } else if status == AVAuthorizationStatus::Denied {
            Self::Denied
        } else if status == AVAuthorizationStatus::Restricted {
            Self::Restricted
        } else {
            Self::NotDetermined
        }
    }
}

/// Whether the app already holds Screen Recording permission.
#[must_use]
pub fn screen_recording_permission() -> Permission {
    if CGPreflightScreenCaptureAccess() {
        Permission::Granted
    } else {
        Permission::NotDetermined
    }
}

/// Shows the Screen Recording prompt; returns whether access is granted afterwards.
///
/// macOS only applies a newly granted permission after the app restarts, which the error message
/// returned by the capture path spells out.
pub fn request_screen_recording() -> bool {
    CGRequestScreenCaptureAccess()
}

/// Camera permission for this app.
#[must_use]
pub fn camera_permission() -> Permission {
    media_permission(true)
}

/// Microphone permission for this app.
#[must_use]
pub fn microphone_permission() -> Permission {
    media_permission(false)
}

fn media_permission(video: bool) -> Permission {
    // SAFETY: the media-type constants are immutable framework strings; reading the weak-linked
    // static is the only unsafe part.
    let media_type = if video {
        unsafe { AVMediaTypeVideo }
    } else {
        unsafe { AVMediaTypeAudio }
    };
    let Some(media_type) = media_type else {
        return Permission::NotDetermined;
    };
    // SAFETY: `authorizationStatusForMediaType` only reads the TCC database; the media-type
    // constant is a live framework string.
    let status = unsafe { AVCaptureDevice::authorizationStatusForMediaType(media_type) };
    Permission::from(status)
}

/// The macOS marketing version, for gating ScreenCaptureKit features by release.
#[must_use]
pub fn macos_major_version() -> isize {
    NSProcessInfo::processInfo()
        .operatingSystemVersion()
        .majorVersion
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn permission_fixes_name_the_settings_pane() {
        let fix = Permission::Denied
            .fix("screen recording", "Screen & System Audio Recording")
            .expect("denied needs a fix");
        assert!(fix.contains("System Settings"));
        assert!(fix.contains("Screen & System Audio Recording"));
        assert!(fix.contains("reopen"), "{fix}");
        assert_eq!(Permission::Granted.fix("camera", "Camera"), None);
        assert!(
            Permission::NotDetermined
                .fix("camera", "Camera")
                .is_some_and(|fix| fix.contains("prompt"))
        );
        assert!(
            Permission::Restricted
                .fix("microphone", "Microphone")
                .is_some_and(|fix| fix.contains("administrator"))
        );
    }
}
