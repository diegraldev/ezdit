//! Sample-accurate mixdown of captured audio blocks into one stereo track.
//!
//! WASAPI loopback and the microphone are two independent streams that share
//! the QPC clock but not necessarily the sample rate. Blocks are placed into a
//! preallocated timeline buffer at `(pts - origin) * rate` frames, resampled
//! with linear interpolation when the device rate differs from the project
//! rate, and summed. Pure Rust so the placement, resampling and clipping rules
//! are unit-tested on Linux as well as Windows.

/// One captured block of interleaved stereo `f32` samples.
#[derive(Debug, Clone, PartialEq)]
pub struct AudioBlock {
    /// Absolute QPC timestamp of the first sample, in seconds.
    pub pts_secs: f64,
    /// Sample rate of this block.
    pub rate: u32,
    /// Interleaved stereo samples (`left, right, left, right, ...`).
    pub samples: Vec<f32>,
}

impl AudioBlock {
    /// Number of stereo frames in the block.
    pub fn frames(&self) -> usize {
        self.samples.len() / 2
    }

    /// Duration in seconds, as implied by the sample count.
    pub fn duration_secs(&self) -> f64 {
        if self.rate == 0 {
            0.0
        } else {
            self.frames() as f64 / f64::from(self.rate)
        }
    }
}

/// A fixed-length stereo timeline that audio blocks are mixed into.
#[derive(Debug, Clone)]
pub struct Mixdown {
    rate: u32,
    data: Vec<f32>,
    /// Blocks that started before the origin and were clamped to frame zero.
    early_blocks: u64,
    /// Blocks that ran past the end of the buffer and were truncated.
    late_blocks: u64,
}

impl Mixdown {
    /// Allocate a silent stereo buffer of `seconds` at `rate`.
    pub fn new(rate: u32, seconds: f64) -> Self {
        let rate = rate.max(1);
        let frames = (seconds.max(0.0) * f64::from(rate)).round() as usize;
        Self {
            rate,
            data: vec![0.0; frames * 2],
            early_blocks: 0,
            late_blocks: 0,
        }
    }

    /// Project sample rate.
    pub fn rate(&self) -> u32 {
        self.rate
    }

    /// Total frames in the timeline.
    pub fn frames(&self) -> usize {
        self.data.len() / 2
    }

    /// Add one block whose first sample sits at `pts_secs - origin_secs`.
    ///
    /// Later blocks simply add on top of earlier ones, so loopback and mic sum.
    pub fn add(&mut self, block: &AudioBlock, origin_secs: f64) {
        if block.rate == 0 || block.samples.len() < 2 {
            return;
        }
        let offset_frames = ((block.pts_secs - origin_secs) * f64::from(self.rate)).round();
        let skip = if offset_frames < 0.0 {
            self.early_blocks += 1;
            (-offset_frames) as usize
        } else {
            0
        };
        let offset = offset_frames.max(0.0) as usize;
        if offset >= self.frames() {
            self.late_blocks += 1;
            return;
        }
        let source_frames = block.frames();
        let ratio = f64::from(self.rate) / f64::from(block.rate);
        let remaining = self.frames() - offset;
        let total = ((source_frames as f64) * ratio).ceil() as usize;
        if total.saturating_sub(skip) > remaining {
            self.late_blocks += 1;
        }
        let produced = total.min(skip.saturating_add(remaining));
        for out_frame in skip..produced {
            let source = out_frame as f64 / ratio;
            let source_index = source.floor() as usize;
            let fraction = (source - source_index as f64) as f32;
            let (left, right) = if source_index + 1 < source_frames {
                let a = source_index * 2;
                let b = (source_index + 1) * 2;
                (
                    lerp(block.samples[a], block.samples[b], fraction),
                    lerp(block.samples[a + 1], block.samples[b + 1], fraction),
                )
            } else {
                let a = source_index.min(source_frames - 1) * 2;
                (block.samples[a], block.samples[a + 1])
            };
            let target = (offset + out_frame) * 2;
            self.data[target] += left;
            self.data[target + 1] += right;
        }
    }

    /// Blocks clamped at the start or truncated at the end.
    pub fn boundary_clamps(&self) -> (u64, u64) {
        (self.early_blocks, self.late_blocks)
    }

    /// Mixed samples clamped to the valid `f32` audio range.
    pub fn samples(&self) -> Vec<f32> {
        self.data
            .iter()
            .map(|sample| sample.clamp(-1.0, 1.0))
            .collect()
    }

    /// Raw (unclamped) mix, for measuring headroom in logs.
    pub fn peak(&self) -> f32 {
        self.data
            .iter()
            .fold(0.0_f32, |peak, sample| peak.max(sample.abs()))
    }
}

fn lerp(a: f32, b: f32, fraction: f32) -> f32 {
    a + (b - a) * fraction
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tone(rate: u32, frames: usize, value: f32) -> AudioBlock {
        AudioBlock {
            pts_secs: 0.0,
            rate,
            samples: vec![value; frames * 2],
        }
    }

    #[test]
    fn silent_buffer_has_the_requested_length() {
        let mix = Mixdown::new(48_000, 1.0);
        assert_eq!(mix.frames(), 48_000);
        assert_eq!(mix.samples().len(), 96_000);
        assert_eq!(mix.peak(), 0.0);
    }

    #[test]
    fn a_block_lands_at_its_timestamp() {
        let mut mix = Mixdown::new(48_000, 1.0);
        let mut block = tone(48_000, 480, 0.5);
        block.pts_secs = 0.5;
        mix.add(&block, 0.0);
        let samples = mix.samples();
        assert_eq!(samples[0], 0.0);
        let start = 24_000 * 2;
        assert_eq!(samples[start], 0.5);
        assert_eq!(samples[start + 1], 0.5);
        assert_eq!(samples[start + 478], 0.5);
        assert_eq!(samples[start + 960], 0.0);
    }

    #[test]
    fn two_streams_sum_and_clip() {
        let mut mix = Mixdown::new(48_000, 0.1);
        let loopback = tone(48_000, 4_800, 0.7);
        let mic = tone(48_000, 4_800, 0.6);
        mix.add(&loopback, 0.0);
        mix.add(&mic, 0.0);
        assert!((mix.peak() - 1.3).abs() < 1e-6);
        assert_eq!(mix.samples()[0], 1.0);
    }

    #[test]
    fn origin_offsets_are_subtracted() {
        let mut mix = Mixdown::new(1_000, 1.0);
        let mut block = tone(1_000, 10, 1.0);
        block.pts_secs = 100.5;
        mix.add(&block, 100.0);
        let samples = mix.samples();
        assert_eq!(samples[0], 0.0);
        assert_eq!(samples[1_000], 1.0);
    }

    #[test]
    fn a_44k_block_is_resampled_into_a_48k_timeline() {
        let mut mix = Mixdown::new(48_000, 1.0);
        let mut block = tone(44_100, 44_100, 1.0);
        block.pts_secs = 0.0;
        mix.add(&block, 0.0);
        let samples = mix.samples();
        assert_eq!(samples[0], 1.0);
        // One second at 44.1k fills one second at 48k, within a sample.
        assert_eq!(samples[48_000 * 2 - 2], 1.0);
        assert_eq!(samples[48_000 * 2 - 1], 1.0);
    }

    #[test]
    fn blocks_outside_the_buffer_are_counted_not_written() {
        let mut mix = Mixdown::new(1_000, 0.1);
        let mut early = tone(1_000, 10, 1.0);
        early.pts_secs = 0.0;
        mix.add(&early, 1.0);
        let mut late = tone(1_000, 10, 1.0);
        late.pts_secs = 2.0;
        mix.add(&late, 1.0);
        assert_eq!(mix.boundary_clamps(), (1, 1));
        // The early tail was trimmed instead of shifted to frame zero.
        assert_eq!(mix.samples()[0], 0.0);
    }

    #[test]
    fn ending_exactly_at_the_buffer_end_is_not_a_clamp() {
        let mut mix = Mixdown::new(1_000, 1.0);
        let mut block = tone(1_000, 1_000, 1.0);
        block.pts_secs = 0.0;
        mix.add(&block, 0.0);
        assert_eq!(mix.boundary_clamps(), (0, 0));
        assert_eq!(mix.samples()[1_998], 1.0);
    }

    #[test]
    fn block_geometry_is_derived_from_samples() {
        let block = tone(48_000, 960, 0.1);
        assert_eq!(block.frames(), 960);
        assert!((block.duration_secs() - 0.02).abs() < 1e-9);
    }
}
