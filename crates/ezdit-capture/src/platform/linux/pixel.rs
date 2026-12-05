//! Raw PipeWire video frames to the RGBA buffers the writer expects.
//!
//! The portal negotiates whichever raw format the compositor prefers; on Wayland that is usually
//! `BGRx` or `NV12`-family planar data, while X11 portals often hand back `RGBx`. Conversion is
//! pure and unit-tested so the frame path stays allocation-only (one `Vec` per delivered frame).

use thiserror::Error;

/// A raw format the ScreenCast portal may negotiate.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum PixelFormat {
    /// Blue, green, red, ignored byte per pixel.
    Bgrx,
    /// Blue, green, red, alpha per pixel.
    Bgra,
    /// Red, green, blue, ignored byte per pixel.
    Rgbx,
    /// Red, green, blue, alpha per pixel.
    Rgba,
    /// Packed 24-bit red, green, blue.
    Rgb,
    /// Planar 4:2:0 YUV.
    I420,
    /// Packed 4:2:2 YUV (`Y0 U Y1 V`).
    Yuy2,
}

impl PixelFormat {
    /// Bytes per pixel for packed formats; zero for planar ones.
    pub(crate) const fn bytes_per_pixel(self) -> usize {
        match self {
            Self::Bgrx | Self::Bgra | Self::Rgbx | Self::Rgba => 4,
            Self::Rgb => 3,
            Self::I420 | Self::Yuy2 => 0,
        }
    }

    /// Bytes in one row of `width` pixels for packed formats.
    pub(crate) const fn row_bytes(self, width: u32) -> usize {
        match self {
            Self::I420 => width as usize,
            Self::Yuy2 => width as usize * 2,
            other => width as usize * other.bytes_per_pixel(),
        }
    }

    /// Bytes a tightly packed frame of this format occupies.
    pub(crate) const fn frame_len(self, width: u32, height: u32) -> usize {
        let width = width as usize;
        let height = height as usize;
        match self {
            Self::I420 => width * height + 2 * width.div_ceil(2) * height.div_ceil(2),
            Self::Yuy2 => width * height * 2,
            other => width * height * other.bytes_per_pixel(),
        }
    }
}

/// Why a frame could not be converted.
#[derive(Debug, Error, PartialEq, Eq)]
pub(crate) enum PixelError {
    /// The buffer is smaller than the negotiated size, which happens mid-teardown.
    #[error(
        "the captured frame was shorter than its announced size; the capture stream is closing."
    )]
    ShortBuffer,
}

/// Converts one raw frame to tightly packed RGBA.
///
/// `stride` is the signed row stride PipeWire reported: negative strides describe bottom-up
/// buffers, and rows may be padded past `width * bytes_per_pixel`.
pub(crate) fn to_rgba(
    format: PixelFormat,
    source: &[u8],
    width: u32,
    height: u32,
    stride: i32,
) -> Result<Vec<u8>, PixelError> {
    if width == 0 || height == 0 {
        return Err(PixelError::ShortBuffer);
    }
    let width_usize = width as usize;
    let height_usize = height as usize;
    let mut output = vec![0_u8; width_usize * height_usize * 4];
    match format {
        PixelFormat::Bgrx | PixelFormat::Bgra => {
            for y in 0..height_usize {
                let row = row(source, y, height_usize, stride, width_usize * 4)?;
                for (x, pixel) in row.as_chunks::<4>().0.iter().enumerate() {
                    let out = (y * width_usize + x) * 4;
                    output[out] = pixel[2];
                    output[out + 1] = pixel[1];
                    output[out + 2] = pixel[0];
                    output[out + 3] = if format == PixelFormat::Bgra {
                        pixel[3]
                    } else {
                        255
                    };
                }
            }
        }
        PixelFormat::Rgbx | PixelFormat::Rgba => {
            for y in 0..height_usize {
                let row = row(source, y, height_usize, stride, width_usize * 4)?;
                for (x, pixel) in row.as_chunks::<4>().0.iter().enumerate() {
                    let out = (y * width_usize + x) * 4;
                    output[out..out + 3].copy_from_slice(&pixel[..3]);
                    output[out + 3] = if format == PixelFormat::Rgba {
                        pixel[3]
                    } else {
                        255
                    };
                }
            }
        }
        PixelFormat::Rgb => {
            for y in 0..height_usize {
                let row = row(source, y, height_usize, stride, width_usize * 3)?;
                for (x, pixel) in row.as_chunks::<3>().0.iter().enumerate() {
                    let out = (y * width_usize + x) * 4;
                    output[out..out + 3].copy_from_slice(pixel);
                    output[out + 3] = 255;
                }
            }
        }
        PixelFormat::Yuy2 => {
            for y in 0..height_usize {
                let row = row(source, y, height_usize, stride, width_usize * 2)?;
                for x in (0..width_usize).step_by(2) {
                    let base = x * 2;
                    let y0 = row[base];
                    let u = row[base + 1];
                    let y1 = row[base + 2];
                    let v = row[base + 3];
                    write_yuv(&mut output, y * width_usize + x, y0, u, v);
                    if x + 1 < width_usize {
                        write_yuv(&mut output, y * width_usize + x + 1, y1, u, v);
                    }
                }
            }
        }
        PixelFormat::I420 => {
            let chroma_width = width_usize.div_ceil(2);
            let chroma_height = height_usize.div_ceil(2);
            let luma_stride = stride.unsigned_abs() as usize;
            let chroma_stride = luma_stride / 2;
            let luma_len = luma_stride * height_usize;
            let chroma_len = chroma_stride * chroma_height;
            if source.len() < luma_len + chroma_len * 2 || chroma_stride < chroma_width {
                return Err(PixelError::ShortBuffer);
            }
            for y in 0..height_usize {
                let luma = &source[y * luma_stride..y * luma_stride + width_usize];
                let chroma_row = y / 2;
                let u_row = &source[luma_len + chroma_row * chroma_stride..];
                let v_row = &source[luma_len + chroma_len + chroma_row * chroma_stride..];
                for x in 0..width_usize {
                    write_yuv(
                        &mut output,
                        y * width_usize + x,
                        luma[x],
                        u_row[x / 2],
                        v_row[x / 2],
                    );
                }
            }
        }
    }
    Ok(output)
}

/// Maps one logical row to its slice, honouring padding and bottom-up strides.
fn row(
    source: &[u8],
    y: usize,
    height: usize,
    stride: i32,
    row_bytes: usize,
) -> Result<&[u8], PixelError> {
    if stride == 0 || y >= height {
        return Err(PixelError::ShortBuffer);
    }
    let stride_abs = stride.unsigned_abs() as usize;
    let physical_row = if stride < 0 { height - 1 - y } else { y };
    let start = physical_row.saturating_mul(stride_abs);
    let end = start.saturating_add(row_bytes);
    source.get(start..end).ok_or(PixelError::ShortBuffer)
}

/// Writes one BT.601 limited-range YUV sample as RGBA.
fn write_yuv(output: &mut [u8], pixel: usize, y: u8, u: u8, v: u8) {
    let luma = f32::from(y) - 16.0;
    let cb = f32::from(u) - 128.0;
    let cr = f32::from(v) - 128.0;
    let r = 1.164 * luma + 1.596 * cr;
    let g = 1.164 * luma - 0.391 * cb - 0.813 * cr;
    let b = 1.164 * luma + 2.018 * cb;
    let base = pixel * 4;
    output[base] = r.clamp(0.0, 255.0).round() as u8;
    output[base + 1] = g.clamp(0.0, 255.0).round() as u8;
    output[base + 2] = b.clamp(0.0, 255.0).round() as u8;
    output[base + 3] = 255;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bgrx_swaps_channels_and_fills_alpha() {
        let source = [10, 20, 30, 0, 40, 50, 60, 0];
        let rgba = to_rgba(PixelFormat::Bgrx, &source, 2, 1, 8).expect("converts");
        assert_eq!(rgba, vec![30, 20, 10, 255, 60, 50, 40, 255]);
    }

    #[test]
    fn rgba_keeps_alpha_and_padding() {
        let source = [1, 2, 3, 4, 5, 6, 7, 8, 99, 99, 99, 99];
        let rgba = to_rgba(PixelFormat::Rgba, &source, 2, 1, 12).expect("converts");
        assert_eq!(rgba, vec![1, 2, 3, 4, 5, 6, 7, 8]);
    }

    #[test]
    fn rgb_packs_three_bytes_per_pixel() {
        let rgba = to_rgba(PixelFormat::Rgb, &[9, 8, 7], 1, 1, 3).expect("converts");
        assert_eq!(rgba, vec![9, 8, 7, 255]);
    }

    #[test]
    fn negative_stride_reads_bottom_up() {
        // Two rows stored bottom-up: the last row in memory is the first on screen.
        let source = [3, 4, 5, 0, 1, 2, 3, 0];
        let rgba = to_rgba(PixelFormat::Rgbx, &source, 1, 2, -4).expect("converts");
        assert_eq!(rgba, vec![1, 2, 3, 255, 3, 4, 5, 255]);
    }

    #[test]
    fn short_buffer_is_an_error_not_a_panic() {
        let error = to_rgba(PixelFormat::Rgbx, &[1, 2, 3], 1, 1, 4);
        assert_eq!(error, Err(PixelError::ShortBuffer));
    }

    #[test]
    fn yuy2_produces_two_rgb_pixels_from_one_macropixel() {
        let rgba = to_rgba(PixelFormat::Yuy2, &[235, 128, 235, 128], 2, 1, 4).expect("converts");
        assert_eq!(&rgba[..4], &[255, 255, 255, 255]);
        assert_eq!(&rgba[4..8], &[255, 255, 255, 255]);
    }

    #[test]
    fn i420_converts_a_black_frame() {
        let luma = [16_u8; 4];
        let chroma = [128_u8; 2];
        let mut source = Vec::new();
        source.extend_from_slice(&luma);
        source.extend_from_slice(&chroma);
        source.extend_from_slice(&chroma);
        let rgba = to_rgba(PixelFormat::I420, &source, 2, 2, 2).expect("converts");
        assert_eq!(rgba.len(), 16);
        assert!(
            rgba.as_chunks::<4>()
                .0
                .iter()
                .all(|pixel| pixel[..3] == [0, 0, 0])
        );
    }
}
