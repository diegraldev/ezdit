//! Decode WASAPI capture buffers to interleaved stereo `f32`.
//!
//! WASAPI shared mode hands back the endpoint's mix format, which is normally
//! 32-bit float or 16-bit PCM at 48 kHz with two to eight channels. The spike
//! only needs a stereo float bed for the AAC encoder, so this module converts
//! any of the formats WASAPI is likely to hand us, downmixes by averaging the
//! extra channels and leaves resampling to the encoder.
//!
//! Pure Rust with tests, so the conversion table is verified on Linux CI too.

/// Sample encoding of one channel in a WASAPI buffer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SampleFormat {
    /// Unsigned 8-bit, silence at 128.
    U8,
    /// Signed 16-bit little-endian.
    I16,
    /// Signed 24-bit little-endian, packed in three bytes.
    I24,
    /// Signed 32-bit little-endian.
    I32,
    /// 32-bit float little-endian.
    F32,
    /// 64-bit float little-endian.
    F64,
}

impl SampleFormat {
    /// Bytes occupied by one sample of one channel.
    pub fn bytes(self) -> usize {
        match self {
            Self::U8 => 1,
            Self::I16 => 2,
            Self::I24 => 3,
            Self::I32 | Self::F32 => 4,
            Self::F64 => 8,
        }
    }

    /// Human-readable name for log lines.
    pub fn name(self) -> &'static str {
        match self {
            Self::U8 => "u8",
            Self::I16 => "i16",
            Self::I24 => "i24",
            Self::I32 => "i32",
            Self::F32 => "f32",
            Self::F64 => "f64",
        }
    }

    fn read(self, bytes: &[u8]) -> f32 {
        match self {
            Self::U8 => (f32::from(bytes[0]) - 128.0) / 128.0,
            Self::I16 => f32::from(i16::from_le_bytes([bytes[0], bytes[1]])) / 32_768.0,
            Self::I24 => {
                let sign = if bytes[2] & 0x80 == 0 { 0 } else { 0xFF };
                let raw = i32::from_le_bytes([bytes[0], bytes[1], bytes[2], sign]);
                raw as f32 / 8_388_608.0
            }
            Self::I32 => {
                i32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]) as f32
                    / 2_147_483_648.0
            }
            Self::F32 => f32::from_le_bytes([bytes[0], bytes[1], bytes[2], bytes[3]]),
            Self::F64 => {
                let raw = f64::from_le_bytes([
                    bytes[0], bytes[1], bytes[2], bytes[3], bytes[4], bytes[5], bytes[6], bytes[7],
                ]);
                raw as f32
            }
        }
    }
}

/// Description of a WASAPI mix format.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PcmFormat {
    /// Sample rate in Hz.
    pub rate: u32,
    /// Interleaved channel count.
    pub channels: u16,
    /// Encoding of each sample.
    pub format: SampleFormat,
}

impl PcmFormat {
    /// Bytes of one frame across all channels.
    pub fn block_align(&self) -> usize {
        self.format.bytes() * usize::from(self.channels)
    }

    /// Convert `data` (whole frames, interleaved) to stereo `f32`.
    ///
    /// Mono is duplicated to both channels; more than two channels are
    /// averaged, which keeps centre and surround energy without a full
    /// downmix matrix. Silence-flags buffers should be zero-filled by the
    /// caller instead of decoded.
    pub fn to_stereo(&self, data: &[u8], out: &mut Vec<f32>) {
        let channels = usize::from(self.channels.max(1));
        let block = self.block_align();
        if block == 0 {
            return;
        }
        out.reserve(data.len() / block * 2);
        let mut frame = [0.0_f32; 32];
        let usable = channels.min(frame.len());
        for raw in data.chunks_exact(block) {
            for (index, slot) in frame.iter_mut().take(usable).enumerate() {
                let start = index * self.format.bytes();
                *slot = self.format.read(&raw[start..start + self.format.bytes()]);
            }
            if usable == 1 {
                out.push(frame[0]);
                out.push(frame[0]);
            } else if usable == 2 {
                out.push(frame[0]);
                out.push(frame[1]);
            } else {
                let sum: f32 = frame.iter().take(usable).sum();
                let mixed = sum / usable as f32;
                out.push(mixed);
                out.push(mixed);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const STEREO_F32: PcmFormat = PcmFormat {
        rate: 48_000,
        channels: 2,
        format: SampleFormat::F32,
    };

    fn f32_bytes(samples: &[f32]) -> Vec<u8> {
        samples
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect()
    }

    #[test]
    fn f32_stereo_round_trips() {
        let data = f32_bytes(&[0.0, 0.5, -0.5, 1.0]);
        let mut out = Vec::new();
        STEREO_F32.to_stereo(&data, &mut out);
        assert_eq!(out, vec![0.0, 0.5, -0.5, 1.0]);
    }

    #[test]
    fn mono_is_duplicated() {
        let format = PcmFormat {
            rate: 44_100,
            channels: 1,
            format: SampleFormat::I16,
        };
        let data: Vec<u8> = [0_i16, 16_384, -32_768]
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        format.to_stereo(&data, &mut out);
        assert_eq!(out.len(), 6);
        assert_eq!(out[0], 0.0);
        assert!((out[2] - 0.5).abs() < 1e-6);
        assert_eq!(out[2], out[3]);
        assert!((out[4] + 1.0).abs() < 1e-6);
    }

    #[test]
    fn u8_is_centred_at_128() {
        let format = PcmFormat {
            rate: 48_000,
            channels: 2,
            format: SampleFormat::U8,
        };
        let mut out = Vec::new();
        format.to_stereo(&[128, 192], &mut out);
        assert_eq!(out[0], 0.0);
        assert!((out[1] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn packed_24_bit_is_signed() {
        let format = PcmFormat {
            rate: 48_000,
            channels: 2,
            format: SampleFormat::I24,
        };
        // -1.0 is 0x800000, +0.5 is 0x400000.
        let data = [0x00, 0x00, 0x80, 0x00, 0x00, 0x40];
        let mut out = Vec::new();
        format.to_stereo(&data, &mut out);
        assert!((out[0] + 1.0).abs() < 1e-6);
        assert!((out[1] - 0.5).abs() < 1e-6);
    }

    #[test]
    fn six_channels_are_averaged() {
        let format = PcmFormat {
            rate: 48_000,
            channels: 6,
            format: SampleFormat::F32,
        };
        // Left = 0.6, right = 0.2, the rest silent: average over six channels.
        let frame = [0.6_f32, 0.2, 0.0, 0.0, 0.0, 0.0];
        let mut out = Vec::new();
        format.to_stereo(&f32_bytes(&frame), &mut out);
        assert_eq!(out.len(), 2);
        assert!((out[0] - 0.8 / 6.0).abs() < 1e-6);
        assert_eq!(out[0], out[1]);
    }

    #[test]
    fn f64_is_converted() {
        let format = PcmFormat {
            rate: 48_000,
            channels: 2,
            format: SampleFormat::F64,
        };
        let data: Vec<u8> = [0.25_f64, -0.25]
            .iter()
            .flat_map(|sample| sample.to_le_bytes())
            .collect();
        let mut out = Vec::new();
        format.to_stereo(&data, &mut out);
        assert_eq!(out, vec![0.25, -0.25]);
    }

    #[test]
    fn partial_frame_is_ignored() {
        let data = f32_bytes(&[1.0, 1.0, 0.5]);
        let mut out = Vec::new();
        STEREO_F32.to_stereo(&data, &mut out);
        assert_eq!(out, vec![1.0, 1.0]);
    }

    #[test]
    fn block_align_matches_the_format() {
        assert_eq!(STEREO_F32.block_align(), 8);
        assert_eq!(SampleFormat::I24.bytes(), 3);
        assert_eq!(SampleFormat::name(SampleFormat::F32), "f32");
    }
}
