//! PCM decoding for ScreenCaptureKit system-audio sample buffers.
//!
//! ScreenCaptureKit reports the audio layout in an `AudioStreamBasicDescription` and hands over an
//! `AudioBufferList` that is planar on most Macs (one buffer per channel) but interleaved when the
//! hardware is configured that way. The session wants interleaved `f32`, so the shape-detection
//! and sample conversion live here, free of FFI and unit-tested on every platform.

use crate::CaptureError;

/// `kAudioFormatFlagIsFloat`.
pub const FLAG_IS_FLOAT: u32 = 1 << 0;
/// `kAudioFormatFlagIsNonInterleaved`.
pub const FLAG_IS_NON_INTERLEAVED: u32 = 1 << 1;
/// `kAudioFormatFlagIsSignedInteger`.
pub const FLAG_IS_SIGNED_INTEGER: u32 = 1 << 2;
/// `kAudioFormatFlagIsBigEndian`.
pub const FLAG_IS_BIG_ENDIAN: u32 = 1 << 5;

/// The parts of an `AudioStreamBasicDescription` the decoder needs.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PcmFormat {
    /// Sample rate in Hz.
    pub sample_rate: u32,
    /// Channel count.
    pub channels: u16,
    /// Bits per sample in one channel.
    pub bits_per_channel: u16,
    /// True for IEEE float samples.
    pub float: bool,
    /// True when a single buffer holds every channel sample-by-sample.
    pub interleaved: bool,
    /// True for big-endian integer samples.
    pub big_endian: bool,
}

impl PcmFormat {
    /// Bytes in one sample of one channel.
    #[must_use]
    pub fn bytes_per_sample(&self) -> usize {
        usize::from(self.bits_per_channel).div_ceil(8)
    }

    /// True when [`interleave`] can decode this format.
    #[must_use]
    pub fn is_supported(&self) -> bool {
        self.channels > 0
            && self.sample_rate > 0
            && matches!(
                (self.float, self.bits_per_channel),
                (true, 32) | (false, 16) | (false, 32)
            )
    }
}

/// Converts `planes` into interleaved f32 samples.
///
/// Planar audio passes one slice per channel in channel order; interleaved audio passes a single
/// slice. Trailing partial frames are dropped, matching how a real-time recorder behaves.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the format is not one this decoder understands, so the take
/// can warn with an actionable message instead of writing silence.
pub fn interleave(
    format: &PcmFormat,
    planes: &[&[u8]],
    out: &mut Vec<f32>,
) -> Result<(), CaptureError> {
    if !format.is_supported() {
        return Err(CaptureError::Start {
            message: format!(
                "system audio arrived as an unsupported format ({} bit, {} channel(s)). Record without system audio or pick another output device.",
                format.bits_per_channel, format.channels
            ),
        });
    }

    let channels = usize::from(format.channels);
    let sample_bytes = format.bytes_per_sample();
    out.clear();

    if format.interleaved {
        let Some(plane) = planes.first() else {
            return Ok(());
        };
        let frame_bytes = sample_bytes * channels;
        if frame_bytes == 0 {
            return Ok(());
        }
        let frames = plane.len() / frame_bytes;
        out.reserve(frames * channels);
        for frame in 0..frames {
            let base = frame * frame_bytes;
            for channel in 0..channels {
                let at = base + channel * sample_bytes;
                out.push(read_sample(format, &plane[at..at + sample_bytes]));
            }
        }
        return Ok(());
    }

    let bytes_per_frame_plane = sample_bytes;
    let frames = planes
        .iter()
        .take(channels)
        .map(|plane| plane.len() / bytes_per_frame_plane)
        .min()
        .unwrap_or(0);
    out.reserve(frames * channels);
    for frame in 0..frames {
        for channel in 0..channels {
            let plane = planes.get(channel).copied().unwrap_or(&[]);
            let at = frame * sample_bytes;
            match plane.get(at..at + sample_bytes) {
                Some(bytes) => out.push(read_sample(format, bytes)),
                None => out.push(0.0),
            }
        }
    }
    Ok(())
}

fn read_sample(format: &PcmFormat, bytes: &[u8]) -> f32 {
    if format.float {
        let value = u32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]);
        return f32::from_bits(value);
    }
    match format.bits_per_channel {
        16 => {
            let raw = if format.big_endian {
                i16::from_be_bytes([bytes[0], bytes[1]])
            } else {
                i16::from_le_bytes([bytes[0], bytes[1]])
            };
            f32::from(raw) / 32_768.0
        }
        _ => {
            let raw = if format.big_endian {
                i32::from_be_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
            } else {
                i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]])
            };
            raw as f32 / 2_147_483_648.0
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn format(float: bool, bits: u16, channels: u16, interleaved: bool) -> PcmFormat {
        PcmFormat {
            sample_rate: 48_000,
            channels,
            bits_per_channel: bits,
            float,
            interleaved,
            big_endian: false,
        }
    }

    fn f32_bytes(values: &[f32]) -> Vec<u8> {
        values
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect()
    }

    #[test]
    fn float32_interleaved_passes_through() {
        let src = f32_bytes(&[0.0, 0.5, -0.5, 1.0]);
        let bytes = src.as_slice();
        let mut out = Vec::new();
        interleave(&format(true, 32, 2, true), &[bytes], &mut out).expect("decodes");
        assert_eq!(out, vec![0.0, 0.5, -0.5, 1.0]);
    }

    #[test]
    fn float32_planar_is_reordered_per_frame() {
        let left = f32_bytes(&[1.0, 2.0]);
        let right = f32_bytes(&[10.0, 20.0]);
        let mut out = Vec::new();
        interleave(
            &format(true, 32, 2, false),
            &[left.as_slice(), right.as_slice()],
            &mut out,
        )
        .expect("decodes");
        assert_eq!(out, vec![1.0, 10.0, 2.0, 20.0]);
    }

    #[test]
    fn int16_interleaved_is_normalised() {
        let samples: Vec<u8> = [0i16, 16_384, -32_768]
            .iter()
            .flat_map(|value| value.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        interleave(&format(false, 16, 1, true), &[samples.as_slice()], &mut out).expect("decodes");
        assert_eq!(out[0], 0.0);
        assert!((out[1] - 0.5).abs() < 1e-6);
        assert_eq!(out[2], -1.0);
    }

    #[test]
    fn int32_planar_is_normalised() {
        let left = i32::MAX.to_le_bytes();
        let right = i32::MIN.to_le_bytes();
        let mut out = Vec::new();
        interleave(&format(false, 32, 2, false), &[&left, &right], &mut out).expect("decodes");
        assert!((out[0] - 1.0).abs() < 1e-6);
        assert_eq!(out[1], -1.0);
    }

    #[test]
    fn partial_frames_are_dropped_and_missing_planes_are_silent() {
        let mut odd = f32_bytes(&[1.0, 2.0, 3.0]);
        odd.push(0); // half a sample
        let mut out = Vec::new();
        interleave(&format(true, 32, 1, true), &[odd.as_slice()], &mut out).expect("decodes");
        assert_eq!(out, vec![1.0, 2.0, 3.0]);

        let left = f32_bytes(&[1.0]);
        let mut out = Vec::new();
        interleave(&format(true, 32, 2, false), &[left.as_slice()], &mut out).expect("decodes");
        assert_eq!(out, vec![1.0, 0.0]);
    }

    #[test]
    fn unsupported_formats_name_the_fix() {
        let mut out = Vec::new();
        let error = interleave(&format(false, 24, 2, true), &[], &mut out)
            .expect_err("24-bit must be rejected");
        assert!(error.to_string().contains("unsupported format"), "{error}");
        assert!(
            error.to_string().contains("without system audio"),
            "{error}"
        );
    }

    #[test]
    fn empty_planes_produce_no_samples() {
        let mut out = vec![9.0];
        interleave(&format(true, 32, 2, true), &[], &mut out).expect("no-op");
        assert!(out.is_empty());
        interleave(&format(true, 32, 2, false), &[&[], &[]], &mut out).expect("no-op");
        assert!(out.is_empty());
    }
}
