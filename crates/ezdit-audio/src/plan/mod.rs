//! Pure audio planning: placements, fades, crossfades, playback windows and mixdown chunks.
//!
//! The module is framework-free and allocation-bounded so the realtime layer (T2.3) and the export
//! pipeline can share one behavioural definition. Ported from `src/engine/audio/*`.

pub mod audio_math;
pub mod chunks;
pub mod envelope;
pub mod mix;
pub mod schedule;

pub use audio_math::{
    AudioRangePlan, ChunkPlacement, estimate_audio_bytes, place_audio_chunk, plan_audio_range,
};
pub use chunks::{
    AudioChunk, DecodedAudio, MixdownError, MixdownReport, MixdownSettings, render_mixdown_chunks,
};
pub use envelope::{
    AudioPlacement, AudioRange, PlacementKind, audio_crossfade_seconds, clip_gain_at,
    collect_audio_placements, normalize_audio_range, placement_source_range,
};
pub use mix::{
    AudioWindow, MixWindowOptions, PcmWindow, audio_frame_count, mix_audio_window,
    normalize_chunk_frames, plan_audio_windows, source_window_frames,
};
pub use schedule::{
    AudioPlan, GainPoint, PlannedAudioClip, audio_audibility_key, audio_gain_key,
    audio_structure_key, build_clip_envelope, has_soloed_tracks, plan_audio_segment,
    plan_audio_window, sample_gain_envelope, track_soloed, track_volume,
};

#[cfg(test)]
mod golden;

use std::cmp::Ordering;

/// NaN-safe `left > right` for the ported planning comparisons.
pub(crate) fn is_greater(left: f64, right: f64) -> bool {
    matches!(left.partial_cmp(&right), Some(Ordering::Greater))
}

/// NaN-safe `left >= right` for the ported planning comparisons.
pub(crate) fn is_at_least(left: f64, right: f64) -> bool {
    matches!(
        left.partial_cmp(&right),
        Some(Ordering::Greater | Ordering::Equal)
    )
}
