//! A/V drift accounting for a capture run.
//!
//! Video frames and audio blocks arrive on two independent clocks (WGC reports
//! `SystemRelativeTime` on the frame, WASAPI reports a QPC timestamp per
//! packet). Once both are mapped to media seconds the only question the S2
//! acceptance run asks is: over 30 s, does the audio stream end within 40 ms of
//! where the video stream ends? Recording both spans is enough — starts are
//! aligned by trimming/padding the later stream at mux time, so drift is
//! `audio_span - video_span` and does not depend on the absolute start time of
//! either stream.
//!
//! This module is pure so it is unit-tested on Linux and on Windows CI.

use std::fmt;

/// Acceptance limit from the S2 card.
pub const DRIFT_LIMIT_SECS: f64 = 0.040;

/// Running statistics for one stream.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct StreamClock {
    first_pts: Option<f64>,
    last_pts: Option<f64>,
    last_end: Option<f64>,
    samples: u64,
    /// Samples that arrived more than `gap_limit` after the previous one ended.
    gaps: u64,
    /// Samples that went backwards in time.
    regressions: u64,
}

impl StreamClock {
    /// Record one sample starting at `pts_secs` and lasting `duration_secs`.
    pub fn record(&mut self, pts_secs: f64, duration_secs: f64) {
        let duration_secs = duration_secs.max(0.0);
        let end = pts_secs + duration_secs;
        if let Some(previous_pts) = self.last_pts
            && pts_secs + 1e-6 < previous_pts
        {
            self.regressions += 1;
        }
        self.last_pts = Some(pts_secs);
        match self.last_end {
            Some(previous_end) => self.last_end = Some(previous_end.max(end)),
            None => {
                self.first_pts = Some(pts_secs);
                self.last_end = Some(end);
            }
        }
        self.samples += 1;
    }

    /// Record a gap between two consecutive samples.
    pub fn record_gap(&mut self) {
        self.gaps += 1;
    }

    /// Timestamp of the first sample, in media seconds.
    pub fn first_pts(&self) -> Option<f64> {
        self.first_pts
    }

    /// End timestamp of the stream, in media seconds.
    pub fn last_end(&self) -> Option<f64> {
        self.last_end
    }

    /// Number of samples recorded.
    pub fn samples(&self) -> u64 {
        self.samples
    }

    /// Number of samples that jumped further than the caller's tolerance.
    pub fn gaps(&self) -> u64 {
        self.gaps
    }

    /// Number of samples that ran backwards in time.
    pub fn regressions(&self) -> u64 {
        self.regressions
    }

    /// Length of the recorded stream in seconds.
    pub fn span(&self) -> Option<f64> {
        match (self.first_pts, self.last_end) {
            (Some(first), Some(last)) => Some(last - first),
            _ => None,
        }
    }
}

/// Both streams of a recording plus the drift verdict.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct AvSync {
    video: StreamClock,
    audio: StreamClock,
}

impl AvSync {
    /// Record one video frame.
    pub fn record_video(&mut self, pts_secs: f64, duration_secs: f64) {
        self.video.record(pts_secs, duration_secs);
    }

    /// Record one audio block.
    pub fn record_audio(&mut self, pts_secs: f64, duration_secs: f64) {
        self.audio.record(pts_secs, duration_secs);
    }

    /// Mark a dropped video frame (caller spotted a capture gap).
    pub fn record_video_gap(&mut self) {
        self.video.record_gap();
    }

    /// Mark a dropped audio packet.
    pub fn record_audio_gap(&mut self) {
        self.audio.record_gap();
    }

    /// Video statistics.
    pub fn video(&self) -> &StreamClock {
        &self.video
    }

    /// Audio statistics.
    pub fn audio(&self) -> &StreamClock {
        &self.audio
    }

    /// Signed A/V drift in seconds: positive means audio runs long.
    pub fn drift(&self) -> Option<f64> {
        match (self.video.span(), self.audio.span()) {
            (Some(video), Some(audio)) => Some(audio - video),
            _ => None,
        }
    }

    /// Drift as reported, with the pass/fail verdict.
    pub fn report(&self) -> SyncReport {
        SyncReport {
            video: self.video,
            audio: self.audio,
            drift_secs: self.drift(),
            limit_secs: DRIFT_LIMIT_SECS,
        }
    }
}

/// Human- and test-readable summary of one run.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SyncReport {
    /// Video stream statistics.
    pub video: StreamClock,
    /// Audio stream statistics.
    pub audio: StreamClock,
    /// Signed drift in seconds, `None` if a stream produced nothing.
    pub drift_secs: Option<f64>,
    /// Acceptance limit this report is judged against.
    pub limit_secs: f64,
}

impl SyncReport {
    /// Whether the run is inside the acceptance limit.
    pub fn within_limit(&self) -> Option<bool> {
        self.drift_secs.map(|drift| drift.abs() <= self.limit_secs)
    }

    /// Whether any stream had a gap or a timestamp that went backwards.
    pub fn is_clean(&self) -> bool {
        self.video.gaps() == 0
            && self.audio.gaps() == 0
            && self.video.regressions() == 0
            && self.audio.regressions() == 0
    }
}

impl fmt::Display for SyncReport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let drift = match self.drift_secs {
            Some(drift) => format!("{:.1} ms", drift * 1000.0),
            None => "n/a (a stream is missing)".to_owned(),
        };
        let verdict = match self.within_limit() {
            Some(true) => "PASS",
            Some(false) => "FAIL",
            None => "INCONCLUSIVE",
        };
        write!(
            f,
            "av-sync {verdict}: drift {drift} (limit ±{:.0} ms), video {} frames/{:.3} s ({} gaps), audio {} blocks/{:.3} s ({} gaps)",
            self.limit_secs * 1000.0,
            self.video.samples(),
            self.video.span().unwrap_or_default(),
            self.video.gaps(),
            self.audio.samples(),
            self.audio.span().unwrap_or_default(),
            self.audio.gaps(),
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn clock_with(samples: usize, step: f64, start: f64) -> StreamClock {
        let mut clock = StreamClock::default();
        for index in 0..samples {
            clock.record(start + index as f64 * step, step);
        }
        clock
    }

    #[test]
    fn equal_spans_have_zero_drift() {
        let mut sync = AvSync::default();
        for frame in 0..1800 {
            sync.record_video(frame as f64 / 60.0, 1.0 / 60.0);
        }
        for block in 0..(30 * 100) {
            sync.record_audio(block as f64 / 100.0, 0.01);
        }
        let report = sync.report();
        assert_eq!(report.drift_secs, Some(0.0));
        assert_eq!(report.within_limit(), Some(true));
        assert_eq!(report.video.samples(), 1800);
        assert_eq!(report.audio.samples(), 3000);
    }

    #[test]
    fn drift_is_measured_independently_of_start_time() {
        let mut sync = AvSync::default();
        for frame in 0..600 {
            sync.record_video(12.0 + frame as f64 / 60.0, 1.0 / 60.0);
        }
        for block in 0..(10 * 100) {
            sync.record_audio(0.5 + block as f64 / 100.0, 0.01);
        }
        assert_eq!(sync.drift(), Some(0.0));
    }

    #[test]
    fn thirty_milliseconds_slip_passes_and_forty_five_fails() {
        let mut passing = AvSync::default();
        for frame in 0..1800 {
            passing.record_video(frame as f64 / 60.0, 1.0 / 60.0);
        }
        for block in 0..3003 {
            passing.record_audio(block as f64 / 100.0, 0.01);
        }
        let report = passing.report();
        assert_eq!(report.within_limit(), Some(true));
        assert!(report.drift_secs.unwrap_or_default() > 0.029);
        assert!(report.drift_secs.unwrap_or_default() < 0.031);

        let mut failing = passing;
        for block in 3003..3006 {
            failing.record_audio(block as f64 / 100.0, 0.01);
        }
        assert_eq!(failing.report().within_limit(), Some(false));
    }

    #[test]
    fn late_audio_start_still_compares_spans() {
        let mut sync = AvSync::default();
        for frame in 0..300 {
            sync.record_video(frame as f64 / 60.0, 1.0 / 60.0);
        }
        for block in 0..(4 * 100) {
            sync.record_audio(1.25 + block as f64 / 100.0, 0.01);
        }
        assert_eq!(sync.video().first_pts(), Some(0.0));
        assert_eq!(sync.audio().first_pts(), Some(1.25));
        assert_eq!(sync.drift(), Some(-1.0));
    }

    #[test]
    fn missing_stream_is_inconclusive() {
        let mut sync = AvSync::default();
        sync.record_video(0.0, 1.0 / 60.0);
        let report = sync.report();
        assert_eq!(report.drift_secs, None);
        assert_eq!(report.within_limit(), None);
        assert!(report.to_string().contains("INCONCLUSIVE"));
    }

    #[test]
    fn gaps_and_regressions_are_counted() {
        let mut sync = AvSync::default();
        sync.record_video(0.0, 0.016);
        sync.record_video(0.5, 0.016);
        sync.record_video_gap();
        sync.record_audio_gap();
        let report = sync.report();
        assert_eq!(report.video.gaps(), 1);
        assert_eq!(report.audio.gaps(), 1);
        assert!(!report.is_clean());
    }

    #[test]
    fn stream_clock_keeps_the_latest_end() {
        let mut clock = StreamClock::default();
        clock.record(0.0, 0.02);
        clock.record(0.01, 0.005);
        assert_eq!(clock.last_end(), Some(0.02));
        assert_eq!(clock.samples(), 2);
        assert_eq!(clock.span(), Some(0.02));
    }

    #[test]
    fn report_is_one_readable_line() {
        let mut sync = AvSync::default();
        for frame in 0..60 {
            sync.record_video(frame as f64 / 60.0, 1.0 / 60.0);
        }
        for block in 0..100 {
            sync.record_audio(block as f64 / 100.0, 0.01);
        }
        let line = sync.report().to_string();
        assert!(line.starts_with("av-sync PASS: drift 0.0 ms"));
        assert!(line.contains("limit ±40 ms"));
        assert!(!line.contains('\n'));
    }

    #[test]
    fn helper_clock_is_consistent() {
        let clock = clock_with(10, 0.05, 2.0);
        assert_eq!(clock.span(), Some(0.5));
        assert_eq!(clock.first_pts(), Some(2.0));
    }
}
