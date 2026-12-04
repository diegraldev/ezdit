//! The captured-frame payload shared by the Windows source and the encoder.

/// One captured desktop frame in BGRA8, tightly packed.
#[derive(Debug, Clone)]
pub struct Frame {
    /// Absolute QPC timestamp in seconds (`SystemRelativeTime`).
    pub pts_secs: f64,
    /// Frame width in pixels.
    pub width: u32,
    /// Frame height in pixels.
    pub height: u32,
    /// `width * height * 4` bytes of BGRA8.
    pub bgra: Vec<u8>,
}
