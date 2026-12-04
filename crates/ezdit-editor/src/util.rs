//! Small numeric and id helpers shared by the pure editor modules.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

/// Clamps `value` between `min` and `max` like `Math.min(Math.max(...))`.
pub(crate) fn clamp(value: f64, min: f64, max: f64) -> f64 {
    value.max(min).min(max)
}

/// Returns `value` when finite, otherwise `fallback`.
pub(crate) fn finite(value: f64, fallback: f64) -> f64 {
    if value.is_finite() { value } else { fallback }
}

/// JavaScript `Math.round`: halves round towards positive infinity.
pub(crate) fn js_round(value: f64) -> f64 {
    (value + 0.5).floor()
}

/// Rounds a time to millisecond precision, matching `Math.round(t * 1000) / 1000`.
pub(crate) fn round_time(time: f64) -> f64 {
    js_round(time * 1000.0) / 1000.0
}

/// Returns the current UTC instant as an ISO-8601 string.
pub(crate) fn now_iso8601() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let days = (seconds / 86_400) as i64;
    let seconds_of_day = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    let hour = seconds_of_day / 3600;
    let minute = (seconds_of_day % 3600) / 60;
    let second = seconds_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.000Z")
}

/// Howard Hinnant's `civil_from_days` algorithm.
fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

static ID_COUNTER: AtomicU64 = AtomicU64::new(0);

/// Generates a random-looking RFC 4122-shaped id without pulling in a UUID crate.
pub(crate) fn new_uuid() -> String {
    let counter = ID_COUNTER.fetch_add(1, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos() as u64)
        .unwrap_or(0);
    let mut state = nanos ^ counter.wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let mut words = [0u32; 4];
    for word in &mut words {
        // xorshift64 keeps the generator allocation-free and deterministic per process.
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        *word = (state >> 32) as u32;
    }
    // Version 4, variant 10xx.
    let a = words[0];
    let b = (words[1] & 0x0fff) | 0x4000;
    let c = (words[2] & 0x3fff) | 0x8000;
    let d = words[3];
    format!(
        "{:08x}-{:04x}-{:04x}-{:04x}-{:04x}{:08x}",
        a,
        b,
        c,
        (d >> 16) as u16,
        d as u16,
        words[1].wrapping_mul(0x85eb_ca6b)
    )
}
