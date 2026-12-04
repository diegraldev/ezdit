//! Console rendering for the two verdicts the spike must produce: fragmented
//! MP4 survival and A/V sync.

use crate::fragment::FragmentReport;
use crate::metrics::SyncSummary;

/// Render the MP4 fragmentation report.
pub fn fragment_report(report: &FragmentReport) -> String {
    let mut out = String::new();
    out.push_str("MP4 structure\n");
    out.push_str(&format!(
        "  boxes        : {}\n",
        report
            .boxes
            .iter()
            .map(|b| b.kind_str())
            .collect::<Vec<_>>()
            .join(" ")
    ));
    out.push_str(&format!(
        "  ftyp/moov/mvex: {}/{}/{}\n",
        yes_no(report.has_ftyp),
        yes_no(report.has_moov),
        yes_no(report.has_mvex)
    ));
    out.push_str(&format!(
        "  moov first   : {}\n",
        yes_no(report.moov_before_first_moof)
    ));
    out.push_str(&format!(
        "  fragments    : {} moof, {} complete moof+mdat pairs\n",
        report.fragment_count(),
        report.paired_fragment_count()
    ));
    out.push_str(&format!(
        "  complete data: {} bytes{}\n",
        report.complete_bytes,
        match report.truncated_at {
            Some(offset) => format!(" (truncated at byte {offset}, as expected after a kill)"),
            None => String::new(),
        }
    ));
    out.push_str(&format!(
        "  verdict      : {}\n",
        if report.survives_kill() {
            "PASS - fragmented, playable prefix survives a kill"
        } else if report.is_fragmented() {
            "FAIL - fragmented, but no complete fragment was written"
        } else {
            "FAIL - not a fragmented MP4 (moov/mvex missing or moov after moof)"
        }
    ));
    out
}

/// Render the A/V sync report.
pub fn sync_report(summary: &SyncSummary) -> String {
    format!(
        "\
A/V sync
  video        : {frames} frames over {video:.3} s
  audio        : {buffers} buffers over {audio:.3} s
  start skew   : {start:+.1} ms (video minus audio)
  drift        : {drift:+.1} ms over {video:.1} s
  tail skew    : {tail:+.1} ms
  max gaps     : video {vgap:.1} ms, audio {agap:.1} ms
  verdict      : {verdict} (budget {budget:.0} ms)
",
        frames = summary.video_frames,
        video = summary.video_seconds,
        buffers = summary.audio_buffers,
        audio = summary.audio_seconds,
        start = summary.start_skew_ms,
        drift = summary.drift_ms,
        tail = summary.tail_skew_ms,
        vgap = summary.max_video_gap_ms,
        agap = summary.max_audio_gap_ms,
        verdict = summary.verdict(),
        budget = crate::metrics::DRIFT_BUDGET_MS,
    )
}

fn yes_no(value: bool) -> &'static str {
    if value { "yes" } else { "no" }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::fragment::scan;
    use crate::metrics::SyncAnalyzer;

    fn sample_file() -> Vec<u8> {
        fn boxed(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
            let size = u32::try_from(8 + payload.len()).expect("test box");
            let mut out = size.to_be_bytes().to_vec();
            out.extend_from_slice(kind);
            out.extend_from_slice(payload);
            out
        }
        let mut file = boxed(b"ftyp", b"isom\0\0\0\0isom");
        let moov = boxed(b"mvex", &[]);
        file.extend_from_slice(&boxed(b"moov", &moov));
        file.extend_from_slice(&boxed(b"moof", &[]));
        file.extend_from_slice(&boxed(b"mdat", &[0; 16]));
        file
    }

    #[test]
    fn fragment_report_shows_pass_for_fragmented_file() {
        let text = fragment_report(&scan(&sample_file()));

        assert!(text.contains("PASS"), "{text}");
        assert!(text.contains("1 moof, 1 complete"), "{text}");
        assert!(text.contains("ftyp/moov/mvex: yes/yes/yes"), "{text}");
    }

    #[test]
    fn fragment_report_shows_fail_for_plain_mp4() {
        let text = fragment_report(&scan(b"not an mp4"));

        assert!(text.contains("FAIL"), "{text}");
    }

    #[test]
    fn sync_report_contains_numbers_and_verdict() {
        let mut analyzer = SyncAnalyzer::default();
        for frame in 0..60 {
            analyzer.push_video(f64::from(frame) / 60.0);
            analyzer.push_audio(f64::from(frame) / 60.0);
        }
        let text = sync_report(&analyzer.summary());

        assert!(text.contains("PASS"), "{text}");
        assert!(text.contains("60 frames"), "{text}");
        assert!(text.contains("budget 40 ms"), "{text}");
    }
}
