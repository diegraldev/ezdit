//! Autosave status copy for the header.

use serde::{Deserialize, Serialize};

/// Autosave state.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SaveStatus {
    /// Nothing to save yet.
    Idle,
    /// A save is in flight.
    Saving,
    /// The last save succeeded.
    Saved,
    /// The last save failed.
    Error,
}

/// Tone used for the status pill.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SaveStatusTone {
    /// Barely there.
    Faint,
    /// Neutral.
    Muted,
    /// Success.
    Success,
    /// Failure.
    Danger,
}

/// One word plus a tone; the status is never colour-only.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveStatusCopy {
    pub label: &'static str,
    pub tone: SaveStatusTone,
}

/// Maps an autosave state to user-facing copy.
#[must_use]
pub fn save_status_copy(status: SaveStatus) -> SaveStatusCopy {
    match status {
        SaveStatus::Saving => SaveStatusCopy {
            label: "Saving",
            tone: SaveStatusTone::Muted,
        },
        SaveStatus::Saved => SaveStatusCopy {
            label: "Saved",
            tone: SaveStatusTone::Success,
        },
        SaveStatus::Error => SaveStatusCopy {
            label: "Save failed",
            tone: SaveStatusTone::Danger,
        },
        SaveStatus::Idle => SaveStatusCopy {
            label: "Local",
            tone: SaveStatusTone::Faint,
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_state_has_one_word_copy_and_a_tone() {
        let expected = [
            (SaveStatus::Idle, "Local", SaveStatusTone::Faint),
            (SaveStatus::Saving, "Saving", SaveStatusTone::Muted),
            (SaveStatus::Saved, "Saved", SaveStatusTone::Success),
            (SaveStatus::Error, "Save failed", SaveStatusTone::Danger),
        ];
        for (status, label, tone) in expected {
            let copy = save_status_copy(status);
            assert_eq!(copy.label, label);
            assert_eq!(copy.tone, tone);
        }
    }
}
