//! Derives a valid ScreenCaptureKit / AVAssetWriter configuration from a
//! display size. Kept platform-independent so it is unit-tested on Linux.

use thiserror::Error;

/// Most encoders reject odd dimensions for 4:2:0 video.
const MIN_DIMENSION: u32 = 2;
/// Default ceiling for the spike's bitrate (bits per second).
const MAX_BITRATE: u64 = 80_000_000;
/// Default floor for the spike's bitrate (bits per second).
const MIN_BITRATE: u64 = 6_000_000;
/// Bits per pixel per frame the heuristic aims for (H.264 defaults land near
/// 0.07–0.12 for screen content with sharp UI text).
const BITS_PER_PIXEL_PER_FRAME: f64 = 0.10;

/// Why a capture plan cannot be built.
#[derive(Debug, Error, PartialEq, Eq)]
pub enum PlanError {
    /// A display reported a zero size (screen not initialised / not awake).
    #[error("the selected display reports a {width}x{height} size, which cannot be captured")]
    EmptyDisplay {
        /// Reported width.
        width: u32,
        /// Reported height.
        height: u32,
    },
    /// The requested frame rate is outside the range ScreenCaptureKit accepts.
    #[error("frame rate {fps} is outside the supported range 1-240; pass a value such as 60")]
    InvalidFps {
        /// Requested frame rate.
        fps: u32,
    },
}

/// Everything the capture and encode paths need to agree on.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CapturePlan {
    /// Encoded width, always even.
    pub width: u32,
    /// Encoded height, always even.
    pub height: u32,
    /// Frames per second requested from ScreenCaptureKit.
    pub fps: u32,
    /// Target H.264 bitrate in bits per second.
    pub video_bitrate: u32,
    /// System-audio sample rate in Hz.
    pub audio_sample_rate: u32,
    /// System-audio channel count.
    pub audio_channels: u16,
}

impl CapturePlan {
    /// Build a plan for a display of `display_width` x `display_height`.
    pub fn new(display_width: u32, display_height: u32, fps: u32) -> Result<Self, PlanError> {
        if display_width == 0 || display_height == 0 {
            return Err(PlanError::EmptyDisplay {
                width: display_width,
                height: display_height,
            });
        }
        if fps == 0 || fps > 240 {
            return Err(PlanError::InvalidFps { fps });
        }

        let width = even(display_width).max(MIN_DIMENSION);
        let height = even(display_height).max(MIN_DIMENSION);
        let pixels = u64::from(width) * u64::from(height);
        let raw = (pixels as f64 * f64::from(fps) * BITS_PER_PIXEL_PER_FRAME) as u64;
        let bitrate = raw.clamp(MIN_BITRATE, MAX_BITRATE);

        Ok(Self {
            width,
            height,
            fps,
            video_bitrate: u32::try_from(bitrate).unwrap_or(u32::MAX),
            audio_sample_rate: 48_000,
            audio_channels: 2,
        })
    }

    /// Megabits per second, for the console report.
    pub fn video_mbps(&self) -> f64 {
        f64::from(self.video_bitrate) / 1_000_000.0
    }
}

fn even(value: u32) -> u32 {
    value & !1
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn builds_a_sane_1080p60_plan() {
        let plan = CapturePlan::new(1920, 1080, 60).expect("valid display");

        assert_eq!(plan.width, 1920);
        assert_eq!(plan.height, 1080);
        assert_eq!(plan.audio_sample_rate, 48_000);
        assert_eq!(plan.audio_channels, 2);
        assert!((8.0..20.0).contains(&plan.video_mbps()), "{plan:?}");
    }

    #[test]
    fn odd_dimensions_become_even() {
        let plan = CapturePlan::new(2561, 1439, 30).expect("valid display");

        assert_eq!(plan.width, 2560);
        assert_eq!(plan.height, 1438);
    }

    #[test]
    fn tiny_displays_get_a_floor() {
        let plan = CapturePlan::new(1, 1, 60).expect("valid display");

        assert_eq!(plan.width, 2);
        assert_eq!(plan.height, 2);
        assert_eq!(
            plan.video_bitrate,
            u32::try_from(MIN_BITRATE).expect("fits")
        );
    }

    #[test]
    fn huge_displays_are_capped() {
        // 8K at 240 fps would ask for > 100 Gbps with a naive heuristic.
        let plan = CapturePlan::new(7680, 4320, 240).expect("valid display");

        assert_eq!(u64::from(plan.video_bitrate), MAX_BITRATE);
    }

    #[test]
    fn zero_display_is_rejected() {
        assert_eq!(
            CapturePlan::new(0, 1080, 60),
            Err(PlanError::EmptyDisplay {
                width: 0,
                height: 1080
            })
        );
    }

    #[test]
    fn bad_frame_rate_is_rejected() {
        assert_eq!(
            CapturePlan::new(1920, 1080, 0),
            Err(PlanError::InvalidFps { fps: 0 })
        );
        assert_eq!(
            CapturePlan::new(1920, 1080, 1_000),
            Err(PlanError::InvalidFps { fps: 1_000 })
        );
    }

    #[test]
    fn error_messages_are_actionable() {
        let message = PlanError::InvalidFps { fps: 0 }.to_string();
        assert!(message.contains("1-240"), "{message}");
        assert!(message.contains("60"), "{message}");
    }
}
