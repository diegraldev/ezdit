#![forbid(unsafe_code)]

//! Project schema, ids and the document [`Store`].
//!
//! Pure edits and migrations land in later task cards (`ops`, `history`, `migrate`, `factory`);
//! this card fixes the data contract and the store surface every UI and engine agent codes
//! against: commands, undo/redo, nested transactions and subscriptions.

pub mod ids;
pub mod schema;

pub use ids::*;
pub use schema::*;

use std::sync::Arc;

/// Maximum number of undo entries kept by the store.
pub const HISTORY_LIMIT: usize = 100;

/// A pure edit command: mutate the project and return `true` when something changed.
pub type EditCommand = Box<dyn FnOnce(&mut Project) -> bool + Send>;

/// One undo entry. The label is shown in the history menu when there is room for it.
#[derive(Clone, Debug)]
pub struct HistoryEntry {
    /// Short human-readable action name, e.g. `Trim clip`.
    pub label: String,
    /// The project snapshot from before the action.
    pub project: Arc<Project>,
}

#[derive(Clone)]
struct Transaction {
    label: String,
    snapshot: Arc<Project>,
    depth: u32,
}

type Listener = Arc<dyn Fn()>;

/// The document store: project, undo history, transactions and change notifications.
///
/// The store is owned by the UI thread. Render, audio and export read an [`Arc<Project>`]
/// snapshot through [`Store::project_arc`]; they never borrow the store itself.
pub struct Store {
    project: Arc<Project>,
    past: Vec<HistoryEntry>,
    future: Vec<HistoryEntry>,
    transaction: Option<Transaction>,
    selected_clip: Option<ClipId>,
    listeners: Vec<(u64, Listener)>,
    next_listener: u64,
}

impl Store {
    /// Creates a store around an existing project with empty history.
    #[must_use]
    pub fn new(project: Project) -> Self {
        Self {
            project: Arc::new(project),
            past: Vec::new(),
            future: Vec::new(),
            transaction: None,
            selected_clip: None,
            listeners: Vec::new(),
            next_listener: 1,
        }
    }

    /// Borrows the current project.
    #[must_use]
    pub fn project(&self) -> &Project {
        &self.project
    }

    /// Returns a cheap snapshot other threads may hold.
    #[must_use]
    pub fn project_arc(&self) -> Arc<Project> {
        Arc::clone(&self.project)
    }

    /// Returns the selected clip id, if any.
    #[must_use]
    pub fn selected_clip(&self) -> Option<&ClipId> {
        self.selected_clip.as_ref()
    }

    /// Replaces the selection and notifies listeners.
    pub fn select_clip(&mut self, clip: Option<ClipId>) {
        if self.selected_clip == clip {
            return;
        }
        self.selected_clip = clip;
        self.notify();
    }

    /// Runs one edit command as a single undo entry.
    ///
    /// Returns `true` when the command reported a change. While a transaction is open the edit
    /// joins the transaction instead of pushing its own undo entry.
    pub fn execute(&mut self, label: impl Into<String>, command: EditCommand) -> bool {
        let label = label.into();
        let previous = Arc::clone(&self.project);
        let project = Arc::make_mut(&mut self.project);
        if !command(project) {
            drop(previous);
            return false;
        }
        if self.transaction.is_some() {
            // The transaction snapshot already covers every mutation; only notify.
        } else {
            self.future.clear();
            self.push_history(HistoryEntry {
                label,
                project: previous,
            });
        }
        self.notify();
        true
    }

    /// Starts a transaction. Nested calls only increase the depth.
    ///
    /// Every edit until the matching [`Store::commit_transaction`] collapses into one undo entry;
    /// [`Store::cancel_transaction`] restores the snapshot taken here.
    pub fn begin_transaction(&mut self, label: impl Into<String>) {
        match &mut self.transaction {
            Some(transaction) => transaction.depth += 1,
            None => {
                self.transaction = Some(Transaction {
                    label: label.into(),
                    snapshot: Arc::clone(&self.project),
                    depth: 1,
                });
            }
        }
    }

    /// Commits the outermost transaction as one undo entry.
    pub fn commit_transaction(&mut self) {
        let Some(mut transaction) = self.transaction.take() else {
            return;
        };
        transaction.depth = transaction.depth.saturating_sub(1);
        if transaction.depth > 0 {
            self.transaction = Some(transaction);
            return;
        }
        if !Arc::ptr_eq(&self.project, &transaction.snapshot) {
            self.future.clear();
            self.push_history(HistoryEntry {
                label: transaction.label,
                project: transaction.snapshot,
            });
        }
        self.notify();
    }

    /// Cancels the open transaction and restores its starting snapshot.
    pub fn cancel_transaction(&mut self) {
        let Some(transaction) = self.transaction.take() else {
            return;
        };
        self.project = transaction.snapshot;
        self.notify();
    }

    /// Returns `true` while a transaction is open.
    #[must_use]
    pub fn in_transaction(&self) -> bool {
        self.transaction.is_some()
    }

    /// Undoes the last entry. Inside a transaction this cancels the gesture instead.
    pub fn undo(&mut self) -> bool {
        if self.cancel_active_transaction() {
            return true;
        }
        let Some(entry) = self.past.pop() else {
            return false;
        };
        let current = HistoryEntry {
            label: entry.label.clone(),
            project: std::mem::replace(&mut self.project, entry.project),
        };
        self.future.push(current);
        self.notify();
        true
    }

    /// Redoes the last undone entry.
    pub fn redo(&mut self) -> bool {
        if self.in_transaction() {
            return false;
        }
        let Some(entry) = self.future.pop() else {
            return false;
        };
        let current = HistoryEntry {
            label: entry.label.clone(),
            project: std::mem::replace(&mut self.project, entry.project),
        };
        self.push_history(current);
        self.notify();
        true
    }

    /// Returns `true` when there is something to undo.
    #[must_use]
    pub fn can_undo(&self) -> bool {
        self.transaction.is_some() || !self.past.is_empty()
    }

    /// Returns `true` when there is something to redo.
    #[must_use]
    pub fn can_redo(&self) -> bool {
        self.future.last().is_some()
    }

    /// Returns the number of undo entries.
    #[must_use]
    pub fn history_len(&self) -> usize {
        self.past.len()
    }

    /// Replaces the document and clears history, selection and any transaction.
    pub fn load_project(&mut self, project: Project) {
        self.project = Arc::new(project);
        self.past.clear();
        self.future.clear();
        self.transaction = None;
        self.selected_clip = None;
        self.notify();
    }

    /// Subscribes to document changes. Returns an id for [`Store::unsubscribe`].
    pub fn subscribe(&mut self, listener: impl Fn() + 'static) -> u64 {
        let id = self.next_listener;
        self.next_listener += 1;
        self.listeners.push((id, Arc::new(listener)));
        id
    }

    /// Removes a listener registered with [`Store::subscribe`].
    pub fn unsubscribe(&mut self, id: u64) {
        self.listeners.retain(|(listener_id, _)| *listener_id != id);
    }

    fn cancel_active_transaction(&mut self) -> bool {
        if let Some(transaction) = self.transaction.take() {
            self.project = transaction.snapshot;
            self.notify();
            true
        } else {
            false
        }
    }

    fn push_history(&mut self, entry: HistoryEntry) {
        self.past.push(entry);
        if self.past.len() > HISTORY_LIMIT {
            let overflow = self.past.len() - HISTORY_LIMIT;
            self.past.drain(0..overflow);
        }
    }

    fn notify(&self) {
        for (_, listener) in &self.listeners {
            listener();
        }
    }
}

/// Returns an iterator over every clip in the project.
pub fn all_clips(project: &Project) -> impl Iterator<Item = &Clip> {
    project.clips()
}

/// Maps a timeline time to source-media seconds for one clip.
///
/// This is the only timeline→source mapping in the workspace; the speed map is the only
/// output↔source mapping.
#[must_use]
pub fn timeline_to_source(clip: &Clip, time: f64) -> f64 {
    Project::timeline_to_source(clip, time)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Store {
        Store::new(Project::blank(ProjectId::from("p"), "Untitled"))
    }

    fn rename(name: &'static str) -> EditCommand {
        Box::new(move |project| {
            if project.name == name {
                return false;
            }
            project.name = name.to_owned();
            true
        })
    }

    #[test]
    fn one_edit_is_one_undo_entry() {
        let mut store = store();
        assert!(store.execute("Rename", rename("A")));
        assert!(store.execute("Rename", rename("B")));
        assert_eq!(store.history_len(), 2);
        assert!(store.undo());
        assert_eq!(store.project().name, "A");
        assert!(store.redo());
        assert_eq!(store.project().name, "B");
    }

    #[test]
    fn unchanged_command_is_not_recorded() {
        let mut store = store();
        assert!(!store.execute("Noop", rename("Untitled")));
        assert_eq!(store.history_len(), 0);
    }

    #[test]
    fn transactions_collapse_edits() {
        let mut store = store();
        store.begin_transaction("Drag");
        assert!(store.execute("Move", rename("A")));
        assert!(store.execute("Move", rename("B")));
        assert_eq!(store.history_len(), 0);
        store.commit_transaction();
        assert_eq!(store.history_len(), 1);
        assert!(store.undo());
        assert_eq!(store.project().name, "Untitled");
    }

    #[test]
    fn cancel_restores_the_snapshot() {
        let mut store = store();
        store.begin_transaction("Drag");
        store.execute("Move", rename("A"));
        store.cancel_transaction();
        assert_eq!(store.project().name, "Untitled");
        assert_eq!(store.history_len(), 0);
    }

    #[test]
    fn undo_during_transaction_cancels_it() {
        let mut store = store();
        store.begin_transaction("Drag");
        store.execute("Move", rename("A"));
        assert!(store.undo());
        assert_eq!(store.project().name, "Untitled");
        assert!(!store.in_transaction());
        assert!(!store.can_undo());
    }

    #[test]
    fn history_is_capped() {
        let mut store = store();
        for index in 0..(HISTORY_LIMIT + 5) {
            let name = format!("Name {index}");
            store.execute(
                "Rename",
                Box::new(move |project| {
                    project.name = name.clone();
                    true
                }),
            );
        }
        assert_eq!(store.history_len(), HISTORY_LIMIT);
    }

    #[test]
    fn listeners_are_notified_and_removable() {
        let mut store = store();
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let counter = Arc::clone(&count);
        let id = store.subscribe(move || {
            counter.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        });
        store.execute("Rename", rename("A"));
        assert_eq!(count.load(std::sync::atomic::Ordering::Relaxed), 1);
        store.unsubscribe(id);
        store.execute("Rename", rename("B"));
        assert_eq!(count.load(std::sync::atomic::Ordering::Relaxed), 1);
    }
}
