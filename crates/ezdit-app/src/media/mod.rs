//! Local media library, import, previews and project files.
//!
//! [`library`] is the framework-free bin model, [`preview`] the hover/scrub rules,
//! [`panel`] the Rune panel, [`picker`] the blocking OS file dialog the app calls from its IO
//! worker, and [`demo`] a deterministic provider for headless tests and the welcome scene.

#![allow(dead_code, unused_imports)] // Consumed by the shell integration card.

pub mod demo;
pub mod library;
pub mod panel;
pub mod picker;
pub mod preview;
pub mod recording_import;

pub use demo::{DemoMedia, demo_assets};
pub use library::{
    AssetSource, BinAsset, Counts, Filter, ImportReport, LibraryStatus, MediaError, MediaLibrary,
    MediaProvider, Relink, RelinkEntry, asset_subtitle, base_name, display_name, format_bytes,
    format_duration, is_supported_media_path, media_kind_for_path,
};
pub use panel::MediaHost;
pub use picker::{pick_media_files, pick_relink_file};
pub use preview::{HoverPreview, PreviewPhase, PreviewWindow};
pub use recording_import::{
    ImportedRecordingAsset, RecordingImport, TakeFile, import_recording, recording_asset_label,
    recording_clip_kind, recording_media_kind,
};

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_model::{AssetId, MediaKind};
    use rune::{Cx, El, Env, Key, KeyEvent, Mods, Runtime};

    struct Panel {
        media: MediaLibrary,
    }

    impl MediaHost for Panel {
        fn media(&self) -> &MediaLibrary {
            &self.media
        }

        fn media_mut(&mut self) -> &mut MediaLibrary {
            &mut self.media
        }

        fn close_relink(&mut self) {
            self.media.close_relink();
        }
    }

    fn view(state: &Panel, _cx: &mut Cx<Panel>) -> El {
        panel::view(state)
    }

    fn runtime() -> Runtime<Panel> {
        let mut state = Panel {
            media: MediaLibrary::demo(demo_assets()),
        };
        state.media.select(Some(AssetId::from("video-1")));
        let mut rt = Runtime::new(state, view, (280.0, 720.0), Env::new(true, 1.0));
        rt.frame(0.0);
        rt
    }

    fn tap(rt: &mut Runtime<Panel>, key: &str) {
        let (x, y) = rt.find(key).unwrap_or_else(|| panic!("{key} is laid out"));
        rt.pointer_down(x, y);
        rt.pointer_up(x, y);
    }

    #[test]
    fn panel_renders_the_demo_grid_and_filters() {
        let rt = runtime();
        for key in [
            "media-panel",
            "media/header",
            "media/filter/all",
            "media/filter/video",
            "media/asset/video-1",
            "media/asset/image-1",
            "media/asset/audio-1",
            "media/selected",
        ] {
            assert!(rt.find(key).is_some(), "{key} is laid out");
        }
    }

    #[test]
    fn tapping_a_filter_narrows_the_grid() {
        let mut rt = runtime();
        tap(&mut rt, "media/filter/audio");
        rt.frame(0.05);
        assert_eq!(rt.state.media.filter, Filter::Audio);
        assert!(rt.find("media/asset/audio-1").is_some());
        assert!(rt.find("media/asset/video-1").is_none());
    }

    #[test]
    fn selecting_a_card_updates_the_footer_and_preview_scrubs() {
        let mut rt = runtime();
        rt.update(|s, _| s.media.select(None));
        rt.frame(0.02);
        tap(&mut rt, "media/asset/audio-1");
        rt.frame(0.05);
        assert_eq!(rt.state.media.selected, Some(AssetId::from("audio-1")));
        assert!(rt.find("media/selected").is_some());

        rt.update(|s, _| {
            s.media.scrub(&AssetId::from("audio-1"), 0.4);
        });
        rt.frame(0.1);
        let active = rt.state.media.preview.playing().cloned().expect("preview");
        assert!((active.progress() - 0.4).abs() < 0.01);
    }

    #[test]
    fn delete_and_backspace_remove_the_selected_asset() {
        for key in [Key::Delete, Key::Backspace] {
            let label = format!("{key:?}");
            let mut rt = runtime();
            tap(&mut rt, "media/asset/audio-1");
            rt.frame(0.05);
            assert_eq!(
                rt.state.media.selected,
                Some(AssetId::from("audio-1")),
                "the card is selected before deleting"
            );

            rt.key(KeyEvent {
                key,
                mods: Mods::default(),
            });
            rt.frame(0.1);
            assert_eq!(rt.state.media.selected, None, "selection clears");
            assert!(
                !rt.state
                    .media
                    .assets
                    .iter()
                    .any(|asset| asset.id == AssetId::from("audio-1")),
                "{label} removes the media item"
            );
            assert!(rt.find("media/asset/audio-1").is_none());
        }
    }

    #[test]
    fn hover_preview_dwells_then_loops() {
        let mut rt = runtime();
        rt.update(|s, _| {
            s.media.hover_enter(&AssetId::from("video-1"), 1.0);
        });
        assert!(!rt.state.media.tick(1.1));
        assert!(rt.state.media.tick(1.3));
        rt.frame(1.3);
        assert!(rt.state.media.preview.is_playing(&AssetId::from("video-1")));
    }

    #[test]
    fn import_adds_supported_files_and_drops_the_rest() {
        let mut rt = runtime();
        rt.update(|s, _| {
            let mut provider = DemoMedia::default();
            let report = s.media.import_paths(
                [
                    std::path::PathBuf::from("/tmp/drop.mp4"),
                    std::path::PathBuf::from("/tmp/readme.txt"),
                ],
                &mut provider,
            );
            assert_eq!(report.imported, 1);
            assert_eq!(report.skipped, 1);
        });
        rt.frame(0.05);
        let imported = rt.state.media.assets.last().expect("imported asset");
        assert!(
            rt.find(&format!(
                "media/asset/{}",
                panel::asset_key(imported.id.as_str())
            ))
            .is_some()
        );
    }

    #[test]
    fn relink_dialog_lists_missing_media() {
        let mut rt = runtime();
        rt.update(|s, _| {
            s.media.assets.push(BinAsset {
                missing: true,
                ..demo_assets().remove(0)
            });
            s.media.open_relink();
        });
        rt.frame(0.05);
        assert!(rt.find("dialog/Relink missing media").is_some());
        assert!(rt.find("relink/video-1").is_some());
    }

    #[test]
    fn empty_library_shows_the_drop_zone() {
        let mut state = Panel {
            media: MediaLibrary::demo(Vec::new()),
        };
        state.media.status = LibraryStatus::Empty;
        let mut rt = Runtime::new(state, view, (280.0, 720.0), Env::new(true, 1.0));
        rt.frame(0.0);
        assert!(rt.find("media/empty").is_some());
    }

    #[test]
    fn demo_assets_cover_all_kinds() {
        let kinds: Vec<MediaKind> = demo_assets().iter().map(|asset| asset.kind).collect();
        assert!(kinds.contains(&MediaKind::Video));
        assert!(kinds.contains(&MediaKind::Image));
        assert!(kinds.contains(&MediaKind::Audio));
    }
}
