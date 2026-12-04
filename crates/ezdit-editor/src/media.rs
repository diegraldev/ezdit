//! Media-hook types the timeline consumes.
//!
//! The timeline never decodes video or audio itself: it accepts already-rendered thumbnails
//! and downsampled peaks from the media engine.

/// Custom drag type set by the media bin and accepted by the timeline.
pub const MEDIA_ASSET_DRAG_TYPE: &str = "application/x-ezdit-media-asset";

/// One filmstrip thumbnail.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq)]
pub struct FilmstripFrame {
    /// Offset into the clip source, in seconds.
    pub time: f64,
    /// Image handle or URL.
    pub url: Option<String>,
}

/// A row of filmstrip thumbnails.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct FilmstripData {
    pub frames: Vec<FilmstripFrame>,
    pub width: Option<u32>,
    pub height: Option<u32>,
}

/// Normalised waveform peaks.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq)]
pub struct WaveformData {
    pub peaks: Vec<f64>,
}

/// Converts interleaved min/max PCM peaks into one positive amplitude per bucket.
#[must_use]
pub fn from_engine_waveform(peaks: &[f64]) -> WaveformData {
    let mut result = Vec::with_capacity(peaks.len() / 2);
    let mut index = 0;
    while index < peaks.len() {
        let min = peaks[index];
        let max = peaks.get(index + 1).copied().unwrap_or(0.0);
        result.push(min.abs().max(max.abs()).min(1.0));
        index += 2;
    }
    WaveformData { peaks: result }
}

/// Resolves a frame's URL, preferring an explicit URL.
#[must_use]
pub fn filmstrip_frame_url(frame: &FilmstripFrame) -> Option<&str> {
    frame.url.as_deref()
}

/// Adapts a filmstrip that already carries times into timeline frame data.
#[must_use]
pub fn from_engine_filmstrip(
    frames: &[(f64, Option<String>)],
    width: Option<u32>,
    height: Option<u32>,
) -> FilmstripData {
    FilmstripData {
        frames: frames
            .iter()
            .map(|(time, url)| FilmstripFrame {
                time: *time,
                url: url.clone(),
            })
            .collect(),
        width,
        height,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interleaved_min_max_becomes_one_amplitude() {
        let waveform = from_engine_waveform(&[0.2, 0.8, -0.9, 0.1, -0.3]);
        assert_eq!(waveform.peaks.len(), 3);
        assert!((waveform.peaks[0] - 0.8).abs() < 1e-9);
        assert!((waveform.peaks[1] - 0.9).abs() < 1e-9);
        // An odd final sample uses a zero max, matching the TS adapter.
        assert!((waveform.peaks[2] - 0.3).abs() < 1e-9);
    }

    #[test]
    fn frame_url_prefers_the_explicit_url() {
        let frame = FilmstripFrame {
            time: 1.0,
            url: Some("blob:one".to_owned()),
        };
        assert_eq!(filmstrip_frame_url(&frame), Some("blob:one"));
        let empty = FilmstripFrame {
            time: 0.0,
            url: None,
        };
        assert_eq!(filmstrip_frame_url(&empty), None);
    }
}
