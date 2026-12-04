//! Undo/redo history and gesture transactions.
//!
//! Mirrors the history half of `src/state/projectStore.ts`: a capped stack of project snapshots,
//! nested transactions that collapse into one entry, cancel, and the rule that an undo during a
//! gesture cancels the gesture instead of unwinding further.

use crate::schema::Project;
use std::sync::Arc;

/// Maximum number of undo entries kept.
pub const HISTORY_LIMIT: usize = 100;

/// One undo entry. The label is shown in the history menu when there is room for it.
#[derive(Clone, Debug)]
pub struct HistoryEntry {
    /// Short human-readable action name, e.g. `Trim clip`.
    pub label: String,
    /// The project snapshot from before the action.
    pub project: Arc<Project>,
}

#[derive(Clone, Debug)]
struct Transaction {
    label: String,
    snapshot: Arc<Project>,
    depth: u32,
}

/// Undo/redo stacks plus the open gesture transaction.
///
/// The store owns one of these and keeps the current project separately; every method that
/// restores a snapshot takes the current project by mutable reference so the two stay in sync.
#[derive(Debug, Default)]
pub struct History {
    past: Vec<HistoryEntry>,
    future: Vec<HistoryEntry>,
    transaction: Option<Transaction>,
}

impl History {
    /// Creates an empty history.
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Drops every snapshot and any open transaction.
    pub fn clear(&mut self) {
        self.past.clear();
        self.future.clear();
        self.transaction = None;
    }

    /// Records one completed edit and clears the redo stack.
    pub fn record(&mut self, label: impl Into<String>, previous: Arc<Project>) {
        self.future.clear();
        self.push(HistoryEntry {
            label: label.into(),
            project: previous,
        });
    }

    /// Starts a transaction. Nested calls only increase the depth.
    pub fn begin(&mut self, label: impl Into<String>, snapshot: Arc<Project>) {
        match &mut self.transaction {
            Some(transaction) => transaction.depth += 1,
            None => {
                self.transaction = Some(Transaction {
                    label: label.into(),
                    snapshot,
                    depth: 1,
                });
            }
        }
    }

    /// Commits the outermost transaction as one undo entry.
    ///
    /// Returns `true` when this call closed the outermost transaction, `false` for a nested
    /// commit or when no transaction is open.
    pub fn commit(&mut self, current: &Arc<Project>) -> bool {
        if let Some(transaction) = self.transaction.as_mut()
            && transaction.depth > 1
        {
            transaction.depth -= 1;
            return false;
        }
        let Some(transaction) = self.transaction.take() else {
            return false;
        };
        if !Arc::ptr_eq(current, &transaction.snapshot) {
            self.record(transaction.label, transaction.snapshot);
        }
        true
    }

    /// Cancels the open transaction and returns its starting snapshot.
    pub fn cancel(&mut self) -> Option<Arc<Project>> {
        self.transaction
            .take()
            .map(|transaction| transaction.snapshot)
    }

    /// Returns `true` while a transaction is open.
    #[must_use]
    pub fn in_transaction(&self) -> bool {
        self.transaction.is_some()
    }

    /// Undoes the last entry. Inside a transaction this cancels the gesture instead.
    ///
    /// Returns `true` when the project changed.
    pub fn undo(&mut self, current: &mut Arc<Project>) -> bool {
        if let Some(transaction) = self.transaction.take() {
            *current = transaction.snapshot;
            return true;
        }
        let Some(entry) = self.past.pop() else {
            return false;
        };
        let previous = std::mem::replace(current, entry.project);
        self.future.push(HistoryEntry {
            label: entry.label,
            project: previous,
        });
        true
    }

    /// Redoes the last undone entry. Returns `false` inside a transaction.
    pub fn redo(&mut self, current: &mut Arc<Project>) -> bool {
        if self.in_transaction() {
            return false;
        }
        let Some(entry) = self.future.pop() else {
            return false;
        };
        let previous = std::mem::replace(current, entry.project);
        self.push(HistoryEntry {
            label: entry.label,
            project: previous,
        });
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
        !self.future.is_empty()
    }

    /// Returns the number of undo entries.
    #[must_use]
    pub fn len(&self) -> usize {
        self.past.len()
    }

    /// Returns `true` when there are no undo entries.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.past.is_empty()
    }

    fn push(&mut self, entry: HistoryEntry) {
        self.past.push(entry);
        if self.past.len() > HISTORY_LIMIT {
            let overflow = self.past.len() - HISTORY_LIMIT;
            self.past.drain(0..overflow);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ProjectId;

    fn project(name: &str) -> Arc<Project> {
        Arc::new(Project::blank(ProjectId::from("p"), name))
    }

    #[test]
    fn undo_and_redo_swap_snapshots() {
        let mut history = History::new();
        let mut current = project("A");
        history.record("Rename", project("Start"));
        assert!(history.can_undo());
        assert!(history.undo(&mut current));
        assert_eq!(current.name, "Start");
        assert!(history.can_redo());
        assert!(history.redo(&mut current));
        assert_eq!(current.name, "A");
    }

    #[test]
    fn nested_transactions_collapse() {
        let mut history = History::new();
        let base = project("Start");
        let mut current = project("A");
        history.begin("Drag", Arc::clone(&base));
        history.begin("Nested", Arc::clone(&base));
        assert!(history.in_transaction());
        assert!(!history.commit(&current));
        assert!(history.in_transaction());
        assert!(history.commit(&current));
        assert!(!history.in_transaction());
        assert_eq!(history.len(), 1);
        assert!(history.undo(&mut current));
        assert_eq!(current.name, "Start");
    }

    #[test]
    fn unchanged_transaction_is_not_recorded() {
        let mut history = History::new();
        let base = project("Start");
        history.begin("Drag", Arc::clone(&base));
        assert!(history.commit(&Arc::clone(&base)));
        assert_eq!(history.len(), 0);
    }

    #[test]
    fn cancel_restores_the_snapshot() {
        let mut history = History::new();
        let base = project("Start");
        history.begin("Drag", Arc::clone(&base));
        let restored = history.cancel().expect("snapshot");
        assert_eq!(restored.name, "Start");
        assert!(!history.in_transaction());
        assert!(Arc::ptr_eq(&restored, &base));
    }

    #[test]
    fn undo_during_a_transaction_cancels_it() {
        let mut history = History::new();
        let base = project("Start");
        let mut current = project("A");
        history.begin("Drag", Arc::clone(&base));
        assert!(history.undo(&mut current));
        assert_eq!(current.name, "Start");
        assert!(!history.in_transaction());
        assert!(!history.can_undo());
        assert!(!history.redo(&mut current));
    }

    #[test]
    fn history_is_capped() {
        let mut history = History::new();
        for index in 0..(HISTORY_LIMIT + 7) {
            history.record("Edit", project(&format!("Name {index}")));
        }
        assert_eq!(history.len(), HISTORY_LIMIT);
    }

    #[test]
    fn clear_drops_everything() {
        let mut history = History::new();
        history.record("Edit", project("Start"));
        history.begin("Drag", project("Start"));
        history.clear();
        assert!(history.is_empty());
        assert!(!history.can_undo());
        assert!(!history.can_redo());
        assert!(!history.in_transaction());
    }
}
