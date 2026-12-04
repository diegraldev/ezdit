//! Whisper audio preparation: resampling, peak normalisation and overlap-aware
//! chunk planning.

use serde::{Deserialize, Serialize};

/// Whisper expects 16 kHz mono audio, the same rate the VAD and caption timings
/// use.
pub const WHISPER_SAMPLE_RATE: u32 = 16_000;

/// Linear-interpolation resampler. Good enough for speech recognition and cheap
/// enough to run on long recordings without an audio worklet.
#[must_use]
pub fn resample_to_16k(audio: &[f32], sample_rate: u32) -> Vec<f32> {
    resample_linear(audio, sample_rate, WHISPER_SAMPLE_RATE)
}

/// Resamples with linear interpolation.
#[must_use]
pub fn resample_linear(audio: &[f32], sample_rate: u32, target_rate: u32) -> Vec<f32> {
    if sample_rate == 0 || target_rate == 0 || audio.is_empty() {
        return Vec::new();
    }
    if sample_rate == target_rate {
        return audio.to_vec();
    }

    let ratio = f64::from(sample_rate) / f64::from(target_rate);
    let length = ((audio.len() as f64) / ratio).floor().max(1.0) as usize;
    let mut output = Vec::with_capacity(length);
    for index in 0..length {
        let position = index as f64 * ratio;
        let left = position.floor() as usize;
        let right = (left + 1).min(audio.len() - 1);
        let fraction = position - left as f64;
        let left_sample = f64::from(audio.get(left).copied().unwrap_or(0.0));
        let right_sample = f64::from(audio.get(right).copied().unwrap_or(0.0));
        output.push((left_sample * (1.0 - fraction) + right_sample * fraction) as f32);
    }
    output
}

/// One planned chunk in samples and seconds.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChunkPlan {
    pub start: f64,
    pub end: f64,
    pub offset: usize,
    pub length: usize,
}

/// Chunk length and overlap overrides.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ChunkOptions {
    /// Chunk length in seconds. Whisper's window is 30 s.
    pub chunk_seconds: Option<f64>,
    /// Overlap between consecutive chunks so words are not cut at the seam.
    pub overlap_seconds: Option<f64>,
}

/// One slice of audio with its source timing.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct AudioChunk<'a> {
    /// First sample in the source buffer.
    pub offset: usize,
    /// Chunk start in seconds on the source timeline.
    pub start: f64,
    /// Chunk end in seconds on the source timeline.
    pub end: f64,
    /// Borrowed samples for this chunk.
    pub audio: &'a [f32],
}

/// Plans overlapping Whisper windows for a whole recording.
#[must_use]
pub fn plan_chunks(
    total_samples: usize,
    sample_rate: u32,
    options: ChunkOptions,
) -> Vec<ChunkPlan> {
    if total_samples == 0 || sample_rate == 0 {
        return Vec::new();
    }
    let chunk_seconds = options.chunk_seconds.unwrap_or(30.0).max(5.0);
    let overlap_seconds = options
        .overlap_seconds
        .unwrap_or(2.0)
        .clamp(0.0, chunk_seconds / 2.0);
    let chunk_samples = (chunk_seconds * f64::from(sample_rate)).round() as usize;
    let step_samples =
        (((chunk_seconds - overlap_seconds) * f64::from(sample_rate)).round() as usize).max(1);

    let mut plans = Vec::new();
    let mut offset = 0;
    while offset < total_samples {
        let end = (offset + chunk_samples).min(total_samples);
        plans.push(ChunkPlan {
            offset,
            length: end - offset,
            start: offset as f64 / f64::from(sample_rate),
            end: end as f64 / f64::from(sample_rate),
        });
        if end >= total_samples {
            break;
        }
        offset += step_samples;
    }
    plans
}

/// Borrows the planned chunks out of the source buffer.
#[must_use]
pub fn chunk_audio<'a>(
    audio: &'a [f32],
    sample_rate: u32,
    options: ChunkOptions,
) -> Vec<AudioChunk<'a>> {
    plan_chunks(audio.len(), sample_rate, options)
        .into_iter()
        .map(|plan| AudioChunk {
            offset: plan.offset,
            start: plan.start,
            end: plan.end,
            audio: &audio[plan.offset..plan.offset + plan.length],
        })
        .collect()
}

/// Peak-normalises quiet recordings before VAD/transcription. Returns a copy.
#[must_use]
pub fn normalize_audio(audio: &[f32], target: f64) -> Vec<f32> {
    let peak = audio
        .iter()
        .fold(0.0_f64, |peak, sample| peak.max(f64::from(sample.abs())));
    if peak == 0.0 || peak >= target {
        return audio.to_vec();
    }
    let gain = target / peak;
    audio
        .iter()
        .map(|sample| (f64::from(*sample) * gain) as f32)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resampling_preserves_rate_and_length() {
        let audio = vec![0.0_f32, 0.5, -0.5, 1.0];
        assert_eq!(resample_to_16k(&audio, WHISPER_SAMPLE_RATE), audio);
        assert_eq!(resample_linear(&audio, 48_000, 16_000).len(), 1);
        assert_eq!(resample_linear(&audio, 16_000, 48_000).len(), 12);
        assert!(resample_linear(&[], 16_000, 8_000).is_empty());
        assert!(resample_linear(&audio, 0, 8_000).is_empty());
    }

    #[test]
    fn chunks_cover_the_buffer_with_overlap() {
        let audio = vec![0.0_f32; 16_000 * 65];
        let plans = plan_chunks(
            audio.len(),
            WHISPER_SAMPLE_RATE,
            ChunkOptions {
                chunk_seconds: Some(30.0),
                overlap_seconds: Some(2.0),
            },
        );
        assert_eq!(plans.len(), 3);
        assert_eq!(plans[0].offset, 0);
        assert_eq!(plans[0].length, 16_000 * 30);
        assert_eq!(plans[1].offset, 16_000 * 28);
        assert_eq!(plans[2].end, 65.0);
        let chunks = chunk_audio(&audio, WHISPER_SAMPLE_RATE, ChunkOptions::default());
        assert_eq!(chunks[0].audio.len(), 16_000 * 30);
        assert!(plan_chunks(0, WHISPER_SAMPLE_RATE, ChunkOptions::default()).is_empty());
    }

    #[test]
    fn normalization_only_touches_quiet_audio() {
        let quiet = vec![0.1_f32, -0.2, 0.05];
        let normalized = normalize_audio(&quiet, 0.85);
        let peak = normalized
            .iter()
            .fold(0.0_f32, |peak, sample| peak.max(sample.abs()));
        assert!((peak - 0.85).abs() < 1e-6);
        let loud = vec![0.9_f32, -0.9];
        assert_eq!(normalize_audio(&loud, 0.85), loud);
        assert_eq!(normalize_audio(&[0.0, 0.0], 0.85), vec![0.0, 0.0]);
    }
}
