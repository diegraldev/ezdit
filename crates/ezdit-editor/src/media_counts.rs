//! Media-bin filter counts.

use ezdit_model::MediaKind;
use serde::{Deserialize, Serialize};

/// A minimal media-bin asset row used for counting.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaAsset {
    pub id: String,
    pub name: String,
    pub kind: MediaKind,
}

/// Counts for the filter tabs.
#[allow(missing_docs)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaCounts {
    pub all: u32,
    pub video: u32,
    pub image: u32,
    pub audio: u32,
}

/// One pass over the library.
#[must_use]
pub fn media_counts(assets: &[MediaAsset]) -> MediaCounts {
    let mut counts = MediaCounts {
        all: assets.len() as u32,
        ..MediaCounts::default()
    };
    for asset in assets {
        match asset.kind {
            MediaKind::Video => counts.video += 1,
            MediaKind::Image => counts.image += 1,
            MediaKind::Audio => counts.audio += 1,
        }
    }
    counts
}

/// Which filter tab is active.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MediaFilter {
    /// Every asset.
    #[default]
    All,
    /// Video only.
    Video,
    /// Stills only.
    Image,
    /// Audio only.
    Audio,
}

/// The visible subset for a filter tab.
#[must_use]
pub fn filter_media_assets(assets: &[MediaAsset], filter: MediaFilter) -> Vec<&MediaAsset> {
    match filter {
        MediaFilter::All => assets.iter().collect(),
        MediaFilter::Video => assets
            .iter()
            .filter(|asset| asset.kind == MediaKind::Video)
            .collect(),
        MediaFilter::Image => assets
            .iter()
            .filter(|asset| asset.kind == MediaKind::Image)
            .collect(),
        MediaFilter::Audio => assets
            .iter()
            .filter(|asset| asset.kind == MediaKind::Audio)
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn asset(id: &str, kind: MediaKind) -> MediaAsset {
        MediaAsset {
            id: id.to_owned(),
            name: id.to_owned(),
            kind,
        }
    }

    #[test]
    fn counts_each_filter_bucket() {
        let assets = [
            asset("a", MediaKind::Video),
            asset("b", MediaKind::Video),
            asset("c", MediaKind::Image),
            asset("d", MediaKind::Audio),
        ];
        let counts = media_counts(&assets);
        assert_eq!(
            counts,
            MediaCounts {
                all: 4,
                video: 2,
                image: 1,
                audio: 1,
            }
        );
        assert_eq!(filter_media_assets(&assets, MediaFilter::Video).len(), 2);
        assert_eq!(filter_media_assets(&assets, MediaFilter::Image).len(), 1);
        assert_eq!(filter_media_assets(&assets, MediaFilter::Audio).len(), 1);
        assert_eq!(filter_media_assets(&assets, MediaFilter::All).len(), 4);
    }
}
