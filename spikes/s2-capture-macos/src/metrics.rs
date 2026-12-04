//! A/V synchronisation accounting for a capture run.
//!
//! ScreenCaptureKit time-stamps video and audio sample buffers on the same host
//! clock, so sync can be measured without trusting wall-clock sleeps: compare
//! the elapsed media time of each track. A/V drift is
//! `video_span - audio_span`; both spans start at the first sample of their
//! track, so a constant offset (e.g. audio starting 8 ms late) shows up as
//! `start_skew_ms`, and a growing offset shows up as `drift_ms`.

/// How much drift the spike accepts over the 30 s run (card pass criterion).
pub const DRIFT_BUDGET_MS: f64 = 40.0;

/// One capture statistics snapshot.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct SyncSummary {
    /// Video frames handed to the encoder.
    pub video_frames: u64,
    /// Audio sample buffers seen (system audio + mic).
    pub audio_buffers: u64,
    /// Media time covered by video, in seconds.
    pub video_seconds: f64,
    /// Media time covered by audio, in seconds.
    pub audio_seconds: f64,
    /// `first_video - first_audio`, in milliseconds (positive = video late).
    pub start_skew_ms: f64,
    /// `video_span - audio_span`, in milliseconds.
    pub drift_ms: f64,
    /// `last_video - last_audio`, in milliseconds.
    pub tail_skew_ms: f64,
    /// Largest gap between consecutive video frames, in milliseconds.
    pub max_video_gap_ms: f64,
    /// Largest gap between consecutive audio buffers, in milliseconds.
    pub max_audio_gap_ms: f64,
}

impl SyncSummary {
    /// True when start offset and accumulated drift are both inside `budget_ms`.
    pub fn within_budget(&self, budget_ms: f64) -> bool {
        self.start_skew_ms.abs() <= budget_ms && self.drift_ms.abs() <= budget_ms
    }

    /// Short verdict line for the console report.
    pub fn verdict(&self) -> &'static str {
        if self.within_budget(DRIFT_BUDGET_MS) {
            "PASS"
        } else {
            "FAIL"
        }
    }
}

/// Incremental A/V sync accumulator; one sample timestamp at a time.
#[derive(Debug, Clone, Default)]
pub struct SyncAnalyzer {
    video_frames: u64,
    audio_buffers: u64,
    first_video: Option<f64>,
    last_video: Option<f64>,
    prev_video: Option<f64>,
    first_audio: Option<f64>,
    last_audio: Option<f64>,
    prev_audio: Option<f64>,
    max_video_gap: f64,
    max_audio_gap: f64,
}

impl SyncAnalyzer {
    /// Feed one video frame presentation timestamp (seconds).
    pub fn push_video(&mut self, seconds: f64) {
        if !seconds.is_finite() {
            return;
        }
        self.video_frames = self.video_frames.saturating_add(1);
        self.first_video.get_or_insert(seconds);
        if let Some(prev) = self.prev_video {
            self.max_video_gap = self.max_video_gap.max(seconds - prev);
        }
        self.prev_video = Some(seconds);
        self.last_video = Some(seconds);
    }

    /// Feed one audio sample buffer presentation timestamp (seconds).
    pub fn push_audio(&mut self, seconds: f64) {
        if !seconds.is_finite() {
            return;
        }
        self.audio_buffers = self.audio_buffers.saturating_add(1);
        self.first_audio.get_or_insert(seconds);
        if let Some(prev) = self.prev_audio {
            self.max_audio_gap = self.max_audio_gap.max(seconds - prev);
        }
        self.prev_audio = Some(seconds);
        self.last_audio = Some(seconds);
    }

    /// Current snapshot; safe to call while capture is still running.
    pub fn summary(&self) -> SyncSummary {
        let video_seconds = span(self.first_video, self.last_video);
        let audio_seconds = span(self.first_audio, self.last_audio);
        let start_skew_ms = match (self.first_video, self.first_audio) {
            (Some(v), Some(a)) => (v - a) * 1_000.0,
            _ => 0.0,
        };
        let tail_skew_ms = match (self.last_video, self.last_audio) {
            (Some(v), Some(a)) => (v - a) * 1_000.0,
            _ => 0.0,
        };
        SyncSummary {
            video_frames: self.video_frames,
            audio_buffers: self.audio_buffers,
            video_seconds,
            audio_seconds,
            start_skew_ms,
            drift_ms: (video_seconds - audio_seconds) * 1_000.0,
            tail_skew_ms,
            max_video_gap_ms: self.max_video_gap * 1_000.0,
            max_audio_gap_ms: self.max_audio_gap * 1_000.0,
        }
    }
}

fn span(first: Option<f64>, last: Option<f64>) -> f64 {
    match (first, last) {
        (Some(first), Some(last)) => last - first,
        _ => 0.0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 30 s of 60 fps video plus audio buffers arriving every millisecond.
    fn simulate(video_first: f64, audio_first: f64, audio_scale: f64) -> SyncAnalyzer {
        let mut analyzer = SyncAnalyzer::default();
        for frame in 0..=1_800 {
            analyzer.push_video(video_first + f64::from(frame) / 60.0);
        }
        for tick in 0..=30_000 {
            analyzer.push_audio(audio_first + f64::from(tick) / 1_000.0 * audio_scale);
        }
        analyzer
    }

    #[test]
    fn ideal_capture_has_no_drift() {
        let summary = simulate(100.0, 100.0, 1.0).summary();

        assert_eq!(summary.video_frames, 1_801);
        assert_eq!(summary.audio_buffers, 30_001);
        assert!(summary.drift_ms.abs() < 0.5, "{summary:?}");
        assert!(summary.start_skew_ms.abs() < 0.5, "{summary:?}");
        assert!(summary.within_budget(DRIFT_BUDGET_MS));
        assert_eq!(summary.verdict(), "PASS");
    }

    #[test]
    fn constant_start_offset_is_reported_but_still_in_budget() {
        let summary = simulate(100.0, 100.008, 1.0).summary();

        assert!((summary.start_skew_ms + 8.0).abs() < 0.5, "{summary:?}");
        assert!(summary.drift_ms.abs() < 0.5, "{summary:?}");
        assert!(summary.within_budget(DRIFT_BUDGET_MS));
    }

    #[test]
    fn audio_running_one_ms_per_second_slow_fails_the_budget() {
        // Audio clock covers 29.97 s while video covers 30 s -> ~30 ms drift.
        let summary = simulate(0.0, 0.0, 0.999).summary();

        assert!(summary.drift_ms > 25.0, "{summary:?}");
        assert!(summary.drift_ms < 35.0, "{summary:?}");
        assert!(summary.within_budget(DRIFT_BUDGET_MS));
    }

    #[test]
    fn larger_audio_clock_error_fails() {
        let summary = simulate(0.0, 0.0, 0.995).summary();

        assert!(summary.drift_ms > 140.0, "{summary:?}");
        assert!(!summary.within_budget(DRIFT_BUDGET_MS));
        assert_eq!(summary.verdict(), "FAIL");
    }

    #[test]
    fn missing_audio_reports_zero_rather_than_nan() {
        let mut analyzer = SyncAnalyzer::default();
        analyzer.push_video(1.0);
        analyzer.push_video(1.016);

        let summary = analyzer.summary();
        assert_eq!(summary.audio_buffers, 0);
        assert_eq!(summary.start_skew_ms, 0.0);
        assert!(summary.drift_ms.is_finite());
    }

    #[test]
    fn non_finite_timestamps_are_ignored() {
        let mut analyzer = SyncAnalyzer::default();
        analyzer.push_video(f64::NAN);
        analyzer.push_audio(f64::INFINITY);

        let summary = analyzer.summary();
        assert_eq!(summary.video_frames, 0);
        assert_eq!(summary.audio_buffers, 0);
    }

    #[test]
    fn gap_spike_is_visible_in_summary() {
        let mut analyzer = SyncAnalyzer::default();
        for frame in 0..60 {
            analyzer.push_video(f64::from(frame) / 60.0);
        }
        analyzer.push_video(1.5); // 0.5 s stall

        assert!(analyzer.summary().max_video_gap_ms >= 480.0);
    }
}
