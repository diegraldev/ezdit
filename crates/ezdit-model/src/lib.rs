#![forbid(unsafe_code)]

//! Project schema, id types, pure edits, migrations and the document [`Store`].
//!
//! The crate is the single source of truth for the `.ezdit/project.json` document. It is pure and
//! I/O-free: the UI thread owns a [`Store`], engines read cheap [`Arc<Project>`] snapshots, and
//! every user edit is a pure function in [`ops`] that returns the input unchanged on a no-op.

pub mod demo;
pub mod factory;
pub mod history;
pub mod ids;
pub mod migrate;
pub mod ops;
pub mod schema;
pub mod store;
pub mod time;

pub use demo::{DEMO_PROJECT_ID, create_demo_project};
pub use factory::{
    create_empty_project, create_empty_project_at, create_track, default_background,
    default_canvas, fresh_id,
};
pub use history::{HISTORY_LIMIT, History, HistoryEntry};
pub use ids::*;
pub use migrate::{ProjectLoadError, migrate_project, migrate_project_json, project_version};
pub use ops::*;
pub use schema::*;
pub use store::{EditCommand, Store};
pub use time::{
    clip_end, format_iso8601, is_clip_active, now_iso8601, source_to_timeline, timeline_to_source,
};

use std::sync::Arc;

/// Returns an iterator over every clip in the project.
pub fn all_clips(project: &Project) -> impl Iterator<Item = &Clip> {
    project.clips()
}

/// Alias kept for callers that think in project snapshots.
pub type ProjectSnapshot = Arc<Project>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn all_clips_walks_every_track() {
        let project = create_demo_project();
        let ids: Vec<&str> = all_clips(&project).map(|clip| clip.id.as_str()).collect();
        assert_eq!(ids, vec!["clip-webcam", "clip-screen", "clip-mic"]);
    }

    #[test]
    fn demo_is_the_document_the_store_opens() {
        let mut store = Store::new(create_demo_project());
        assert_eq!(store.project().id.as_str(), DEMO_PROJECT_ID);
        assert!(!store.can_undo());
        assert!(store.execute(
            "Rename",
            Box::new(|project| {
                project.name = "Renamed".to_owned();
                true
            })
        ));
        assert!(store.undo());
        assert_eq!(store.project().name, "Demo — Ship faster");
    }
}
