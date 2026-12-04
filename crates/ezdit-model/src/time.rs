//! Timeline↔source time mapping and wall-clock helpers.
//!
//! [`timeline_to_source`] is the only timeline→source mapping in the workspace; the speed map
//! (owned by `ezdit-autoedit`) is the only output↔source mapping. The helpers mirror
//! `src/engine/media/time.ts`.

use crate::schema::Clip;
use std::time::{SystemTime, UNIX_EPOCH};

/// Converts a timeline time to a time inside the clip's source media.
#[must_use]
pub fn timeline_to_source(clip: &Clip, timeline_time: f64) -> f64 {
    clip.source_in + (timeline_time - clip.start)
}

/// Converts a source-media time back to a timeline time.
#[must_use]
pub fn source_to_timeline(clip: &Clip, source_time: f64) -> f64 {
    clip.start + (source_time - clip.source_in)
}

/// Returns `true` while the clip is visible: `start <= time < start + duration`.
#[must_use]
pub fn is_clip_active(clip: &Clip, time: f64) -> bool {
    time >= clip.start && time < clip.start + clip.duration
}

/// Returns the timeline time where the clip ends.
#[must_use]
pub fn clip_end(clip: &Clip) -> f64 {
    clip.start + clip.duration
}

/// Current UTC time as an ISO-8601 string with millisecond precision.
///
/// This is the same shape as JavaScript's `new Date().toISOString()`, which the reference
/// writes into `createdAt` / `updatedAt`. The date math is dependency-free.
#[must_use]
pub fn now_iso8601() -> String {
    let (seconds, millis) = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| (elapsed.as_secs() as i64, elapsed.subsec_millis()))
        .unwrap_or((0, 0));
    format_iso8601(seconds, millis)
}

/// Formats a Unix timestamp (whole seconds plus milliseconds) as ISO-8601 UTC.
#[must_use]
pub fn format_iso8601(unix_seconds: i64, millis: u32) -> String {
    let days = unix_seconds.div_euclid(86_400);
    let seconds_of_day = unix_seconds.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let hour = seconds_of_day / 3_600;
    let minute = (seconds_of_day % 3_600) / 60;
    let second = seconds_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Howard Hinnant's `civil_from_days`: days since the Unix epoch → `(year, month, day)`.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let shifted = days + 719_468;
    let era = if shifted >= 0 {
        shifted
    } else {
        shifted - 146_096
    } / 146_097;
    let day_of_era = shifted - era * 146_097; // [0, 146096]
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let year = year_of_era + era * 400;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_prime = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_prime + 2) / 5 + 1;
    let month = if month_prime < 10 {
        month_prime + 3
    } else {
        month_prime - 9
    };
    let year = if month <= 2 { year + 1 } else { year };
    (year, month as u32, day as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::schema::ClipKind;
    use crate::{Clip, ClipId, Extra, Transform};

    fn clip() -> Clip {
        Clip {
            id: ClipId::from("c"),
            name: "Clip".into(),
            kind: ClipKind::Screen,
            start: 2.0,
            duration: 3.0,
            source_in: 1.0,
            media_id: None,
            transform: Transform::default(),
            keyframes: Default::default(),
            volume: 1.0,
            fade_in: 0.0,
            fade_out: 0.0,
            video_fade_in: 0.0,
            video_fade_out: 0.0,
            crossfade: None,
            muted: false,
            effects: Default::default(),
            shadow: None,
            crop: None,
            mask: None,
            frame: None,
            extra: Extra::new(),
        }
    }

    #[test]
    fn mappings_round_trip_without_clamping() {
        let clip = clip();
        assert!((timeline_to_source(&clip, 3.0) - 2.0).abs() < 1e-12);
        assert!((source_to_timeline(&clip, 2.0) - 3.0).abs() < 1e-12);
        assert!((timeline_to_source(&clip, 0.0) + 1.0).abs() < 1e-12);
    }

    #[test]
    fn activity_is_half_open() {
        let clip = clip();
        assert!(!is_clip_active(&clip, 1.999));
        assert!(is_clip_active(&clip, 2.0));
        assert!(is_clip_active(&clip, 4.999));
        assert!(!is_clip_active(&clip, 5.0));
        assert!((clip_end(&clip) - 5.0).abs() < 1e-12);
    }

    #[test]
    fn iso8601_matches_known_instants() {
        assert_eq!(format_iso8601(0, 0), "1970-01-01T00:00:00.000Z");
        assert_eq!(format_iso8601(1_704_067_200, 0), "2024-01-01T00:00:00.000Z");
        assert_eq!(format_iso8601(1_709_164_800, 0), "2024-02-29T00:00:00.000Z");
        assert_eq!(
            format_iso8601(1_735_689_600, 123),
            "2025-01-01T00:00:00.123Z"
        );
    }

    #[test]
    fn now_is_well_formed() {
        let now = now_iso8601();
        assert_eq!(now.len(), 24, "unexpected timestamp {now}");
        assert!(now.ends_with('Z'));
    }
}
