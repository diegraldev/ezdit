//! Committing builder results as exactly one undo entry.

use ezdit_model::{Project, Store};

/// Replaces the store's project with `next` as one undo entry.
///
/// Returns `false` when the document is unchanged. An open transaction absorbs the edit, which
/// mirrors the TS `commitTimelineProject`.
pub fn commit_timeline_project(store: &mut Store, next: Project, label: &str) -> bool {
    if store.project() == &next {
        return false;
    }
    store.execute(
        label,
        Box::new(move |project| {
            if *project == next {
                return false;
            }
            *project = next;
            true
        }),
    )
}

/// Commits a placement result. The caller selects the first inserted clip separately.
pub fn commit_placement(store: &mut Store, next: Project) -> bool {
    commit_timeline_project(store, next, "Insert media")
}
