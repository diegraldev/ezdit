//! Pixel-format conversions for ScreenCaptureKit frame buffers.
//!
//! ScreenCaptureKit delivers `CVPixelBuffer`s. We ask for 32-bit BGRA because the session stores
//! frames as RGBA byte vectors; a float or YUV format would need a colour-conversion pass on every
//! frame. The conversion below is stride-aware (CoreVideo pads rows) and reuses the caller's buffer
//! so the capture thread does not allocate a fresh frame every tick.

use crate::CaptureError;

/// Bytes per pixel of the BGRA/RGBA formats.
pub const BYTES_PER_PIXEL: usize = 4;

/// `kCVPixelFormatType_32BGRA` ('BGRA').
pub const PIXEL_FORMAT_32BGRA: u32 = 0x4247_5241;

/// Converts a BGRA image with `bytes_per_row` stride into tightly packed RGBA.
///
/// `out` is cleared and refilled, keeping its allocation between frames.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the buffer is smaller than the described image, which means
/// the display changed size mid-stream and the frame must be dropped.
pub fn bgra_to_rgba(
    src: &[u8],
    width: usize,
    height: usize,
    bytes_per_row: usize,
    out: &mut Vec<u8>,
) -> Result<(), CaptureError> {
    if width == 0 || height == 0 {
        return Err(CaptureError::Start {
            message: "the screen delivered an empty frame; pick the source again.".to_owned(),
        });
    }
    let row_bytes = width * BYTES_PER_PIXEL;
    if bytes_per_row < row_bytes {
        return Err(CaptureError::Start {
            message: "the screen delivered a malformed frame (row stride). Try recording again."
                .to_owned(),
        });
    }
    let last_row_start = bytes_per_row
        .checked_mul(height.saturating_sub(1))
        .and_then(|offset| offset.checked_add(row_bytes))
        .ok_or_else(empty_frame)?;
    if src.len() < last_row_start {
        return Err(empty_frame());
    }

    out.clear();
    out.reserve(row_bytes.saturating_mul(height));
    for row in 0..height {
        let start = row * bytes_per_row;
        let (pixels, _) = src[start..start + row_bytes].as_chunks::<BYTES_PER_PIXEL>();
        for pixel in pixels {
            out.push(pixel[2]);
            out.push(pixel[1]);
            out.push(pixel[0]);
            out.push(pixel[3]);
        }
    }
    Ok(())
}

/// Converts tightly packed RGB (the webcam's decoded frame) into packed RGBA with opaque alpha.
///
/// # Errors
///
/// Returns [`CaptureError::Start`] when the byte length is not a whole number of pixels, which means
/// the camera reported a size it did not deliver.
pub fn rgb_to_rgba(src: &[u8], out: &mut Vec<u8>) -> Result<(), CaptureError> {
    out.clear();
    if !src.len().is_multiple_of(3) {
        return Err(CaptureError::Start {
            message: "the camera delivered a malformed frame. Pick another camera.".to_owned(),
        });
    }
    out.reserve(src.len() / 3 * BYTES_PER_PIXEL);
    for pixel in src.as_chunks::<3>().0 {
        out.push(pixel[0]);
        out.push(pixel[1]);
        out.push(pixel[2]);
        out.push(255);
    }
    Ok(())
}

fn empty_frame() -> CaptureError {
    CaptureError::Start {
        message: "the screen delivered a truncated frame; try recording again.".to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn swaps_red_and_blue() {
        let src = [1, 2, 3, 4, 5, 6, 7, 8];
        let mut out = Vec::new();
        bgra_to_rgba(&src, 2, 1, 8, &mut out).expect("converts");
        assert_eq!(out, vec![3, 2, 1, 4, 7, 6, 5, 8]);
    }

    #[test]
    fn honours_row_padding() {
        // Two 1-pixel rows with two bytes of padding after each row.
        let src = [
            10, 20, 30, 40, 0, 0, // row 0
            50, 60, 70, 80, 0, 0, // row 1
        ];
        let mut out = Vec::new();
        bgra_to_rgba(&src, 1, 2, 6, &mut out).expect("converts");
        assert_eq!(out, vec![30, 20, 10, 40, 70, 60, 50, 80]);
    }

    #[test]
    fn reuses_the_output_allocation() {
        let src = [1, 2, 3, 4];
        let mut out = Vec::with_capacity(64);
        let capacity = out.capacity();
        bgra_to_rgba(&src, 1, 1, 4, &mut out).expect("converts");
        assert_eq!(out, vec![3, 2, 1, 4]);
        bgra_to_rgba(&src, 1, 1, 4, &mut out).expect("converts again");
        assert_eq!(out.len(), 4);
        assert_eq!(out.capacity(), capacity);
    }

    #[test]
    fn rejects_short_buffers_and_bad_sizes() {
        let src = [0u8; 4];
        let mut out = Vec::new();
        assert!(bgra_to_rgba(&src, 2, 1, 8, &mut out).is_err());
        assert!(bgra_to_rgba(&src, 1, 1, 3, &mut out).is_err());
        assert!(bgra_to_rgba(&[], 0, 1, 0, &mut out).is_err());
        // The last row may be padded away: only the visible pixels must be present.
        let mut row = Vec::new();
        bgra_to_rgba(&[1, 2, 3, 4], 1, 1, 64, &mut row).expect("one row fits");
        assert_eq!(row.len(), 4);
    }

    #[test]
    fn rgb_gains_an_opaque_alpha() {
        let mut out = Vec::new();
        rgb_to_rgba(&[1, 2, 3, 4, 5, 6], &mut out).expect("converts");
        assert_eq!(out, vec![1, 2, 3, 255, 4, 5, 6, 255]);
        assert!(rgb_to_rgba(&[1, 2], &mut out).is_err());
        assert!(out.is_empty());
    }

    #[test]
    fn overflows_do_not_panic() {
        let mut out = Vec::new();
        assert!(bgra_to_rgba(&[0u8; 8], 1, usize::MAX, 4, &mut out).is_err());
    }
}
