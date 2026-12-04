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

#[cfg(test)]
mod tests {
    use super::*;
    use ezdit_model::ProjectId;

    fn blank() -> Project {
        Project::blank(ProjectId::from("p"), "Untitled")
    }

    fn renamed() -> Project {
        Project {
            name: "Renamed".to_owned(),
            ..blank()
        }
    }

    #[test]
    fn unchanged_project_is_not_committed() {
        let mut store = Store::new(blank());
        assert!(!commit_timeline_project(&mut store, blank(), "Rename"));
        assert_eq!(store.history_len(), 0);
    }

    #[test]
    fn changed_project_is_one_undo_entry() {
        let mut store = Store::new(blank());
        assert!(commit_timeline_project(&mut store, renamed(), "Rename"));
        assert_eq!(store.history_len(), 1);
        assert!(store.undo());
        assert_eq!(store.project().name, "Untitled");
    }

    #[test]
    fn open_transaction_absorbs_the_edit() {
        let mut store = Store::new(blank());
        store.begin_transaction("Gesture");
        assert!(commit_timeline_project(&mut store, renamed(), "Rename"));
        assert_eq!(store.history_len(), 0);
        store.commit_transaction();
        assert_eq!(store.history_len(), 1);
    }
}
