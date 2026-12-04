//! Non-Windows stand-ins for the Win32 modules.
//!
//! Only used so the FFmpeg orchestration in [`crate::pipeline`] is type-checked
//! and linted on Linux CI. Every call reports that the platform is unsupported;
//! nothing here records anything.

pub mod wgc {
    use crate::frame::Frame;
    use crate::{Result, SpikeError};

    /// Stand-in for a WGC session.
    pub struct ScreenCapture;

    impl ScreenCapture {
        /// Always fails: WGC is Windows-only.
        pub fn open(_display: usize) -> Result<Self> {
            Err(SpikeError::Unavailable(
                "Windows Graphics Capture is only available on Windows.".to_owned(),
            ))
        }

        /// Always empty on non-Windows hosts.
        pub fn try_next_frame(&mut self) -> Result<Option<Frame>> {
            Ok(None)
        }
    }
}

pub mod wasapi {
    use crate::Result;
    use crate::mixdown::AudioBlock;

    /// Stand-in for a WASAPI session.
    pub struct AudioCapture {
        _private: (),
    }

    impl AudioCapture {
        /// Always fails: WASAPI is Windows-only.
        pub fn start(_loopback: bool, _microphone: bool) -> Result<Self> {
            Err(crate::SpikeError::Unavailable(
                "WASAPI capture is only available on Windows.".to_owned(),
            ))
        }

        /// Always empty on non-Windows hosts.
        pub fn drain(&self) -> Vec<AudioBlock> {
            Vec::new()
        }

        /// Always empty on non-Windows hosts.
        pub fn stop(self) -> Vec<AudioBlock> {
            Vec::new()
        }
    }
}

pub mod hud {
    use crate::Result;

    /// Stand-in for the capture-excluded HUD.
    pub struct Hud;

    impl Hud {
        /// Always fails: the HUD is a Win32 window.
        pub fn spawn(_label: &str) -> Result<Self> {
            Err(crate::SpikeError::Unavailable(
                "The capture-excluded HUD is only available on Windows.".to_owned(),
            ))
        }
    }
}
