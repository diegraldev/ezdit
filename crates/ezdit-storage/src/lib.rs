//! Project bundles, library index, autosave and media registry.
//!
//! A project is a folder on disk (see `docs/ARCHITECTURE.md`, "Rust architecture"):
//!
//! ```text
//! ~/Videos/ezdit/<Name>.ezdit/
//!   project.json
//!   media/<assetId>.<ext>
//!   telemetry/<assetId>.json
//!   cache/
//! ```
//!
//! Every write is atomic (temp file + rename) and every error has one actionable sentence.

#![forbid(unsafe_code)]

use ezdit_core::{AssetId, ProjectId, UserError};
use ezdit_model::Project;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use thiserror::Error;

/// Errors storage can return.
#[derive(Debug, Error)]
pub enum StorageError {
    /// A disk read or write failed.
    #[error("Could not access {path}: {message}")]
    Io {
        /// Path involved.
        path: String,
        /// Underlying reason.
        message: String,
    },

    /// The project JSON is not valid.
    #[error("This project file is damaged: {message}")]
    InvalidProject {
        /// What is wrong, in one sentence.
        message: String,
    },

    /// A referenced media file is missing.
    #[error("The media file for {asset} is missing; use Relink to point at it again.")]
    MissingMedia {
        /// Asset id whose file is gone.
        asset: String,
    },

    /// The disk is full.
    #[error("There is not enough free disk space to save this project.")]
    Quota,

    /// A file operation was refused by the OS.
    #[error("Permission denied for {path}; choose a folder you can write to.")]
    Permission {
        /// Path that was refused.
        path: String,
    },
}

impl StorageError {
    /// Wraps an I/O error with its path.
    #[must_use]
    pub fn io(path: impl AsRef<Path>, error: &std::io::Error) -> Self {
        Self::Io {
            path: path.as_ref().display().to_string(),
            message: error.to_string(),
        }
    }
}

impl From<StorageError> for UserError {
    fn from(error: StorageError) -> Self {
        match error {
            StorageError::MissingMedia { asset } => {
                Self::media(format!("the media file for {asset} is missing"))
            }
            StorageError::InvalidProject { message } => Self::project(message),
            other => Self::project(other.to_string()),
        }
    }
}

/// Autosave status shown in the status bar.
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", tag = "state", content = "message")]
pub enum SaveStatus {
    /// Nothing to save yet.
    #[default]
    Idle,
    /// A write is in flight.
    Saving,
    /// The newest snapshot is on disk.
    Saved,
    /// The last write failed; the message is user-readable.
    Error(String),
}

/// One recent project in the library index.
#[allow(missing_docs)]
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryEntry {
    pub id: ProjectId,
    pub name: String,
    pub path: PathBuf,
    pub updated_at: String,
    pub thumbnail: Option<PathBuf>,
}

/// The recent-projects index stored in app data.
#[allow(missing_docs)]
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryIndex {
    pub entries: Vec<LibraryEntry>,
    pub last_opened: Option<ProjectId>,
}

/// Paths inside one project bundle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BundlePaths {
    root: PathBuf,
}

impl BundlePaths {
    /// Wraps an existing bundle folder.
    #[must_use]
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// Returns the bundle root.
    #[must_use]
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// Returns `project.json`.
    #[must_use]
    pub fn project_json(&self) -> PathBuf {
        self.root.join("project.json")
    }

    /// Returns the `media/` folder.
    #[must_use]
    pub fn media_dir(&self) -> PathBuf {
        self.root.join("media")
    }

    /// Returns the `telemetry/` folder.
    #[must_use]
    pub fn telemetry_dir(&self) -> PathBuf {
        self.root.join("telemetry")
    }

    /// Returns the `cache/` folder.
    #[must_use]
    pub fn cache_dir(&self) -> PathBuf {
        self.root.join("cache")
    }

    /// Returns the media path for an asset id with an extension.
    #[must_use]
    pub fn media_path(&self, asset: &AssetId, extension: &str) -> PathBuf {
        self.media_dir().join(format!("{asset}.{extension}"))
    }
}

/// The on-disk operations the UI needs from a project bundle.
pub trait ProjectBundle {
    /// Writes the project atomically.
    fn save(&self, project: &Project) -> Result<(), StorageError>;

    /// Reads and migrates the project.
    fn load(&self) -> Result<Project, StorageError>;

    /// Copies or links one media file into the bundle.
    fn import_media(
        &self,
        source: &Path,
        asset: &AssetId,
        copy: bool,
    ) -> Result<ImportOutcome, StorageError>;
}

/// How an imported media file is referenced by the bundle.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ImportOutcome {
    /// The file was copied into `media/`.
    Copied(PathBuf),
    /// The original absolute path is stored and fingerprinted.
    Linked(PathBuf),
}

/// Resolves media ids to files for the engine.
pub trait MediaRegistry {
    /// Returns the absolute path for a registered asset.
    fn media_path(&self, asset: &AssetId) -> Result<PathBuf, StorageError>;

    /// Registers an existing file, copying it or linking it.
    fn register(
        &mut self,
        asset: AssetId,
        source: &Path,
        copy: bool,
    ) -> Result<ImportOutcome, StorageError>;

    /// Drops a registration without deleting shared media.
    fn unregister(&mut self, asset: &AssetId) -> bool;
}

/// Debounced autosave with serialised, newest-only writes.
///
/// The implementation lands in T1.7; the constructor shape is frozen here so the shell can wire
/// the status bar before storage exists.
pub struct Autosave {
    status: SaveStatus,
}

impl Autosave {
    /// Creates an autosave bound to a save callback.
    #[must_use]
    pub fn new() -> Self {
        Self {
            status: SaveStatus::Idle,
        }
    }

    /// Queues a snapshot, replacing any older pending one.
    pub fn schedule(&mut self, project: &Project) {
        let _ = project;
        unimplemented!("T1.7 implements autosave")
    }

    /// Writes the newest snapshot immediately.
    pub fn flush(&mut self) -> Result<(), StorageError> {
        unimplemented!("T1.7 implements autosave")
    }

    /// Returns the current save status.
    #[must_use]
    pub fn status(&self) -> &SaveStatus {
        &self.status
    }
}

impl Default for Autosave {
    fn default() -> Self {
        Self::new()
    }
}

/// Returns `<app data>/library.json` for a platform app-data directory.
#[must_use]
pub fn library_path(app_data: &Path) -> PathBuf {
    app_data.join("library.json")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bundle_paths_match_the_documented_layout() {
        let paths = BundlePaths::new("/tmp/My Project.ezdit");
        assert_eq!(
            paths.project_json(),
            Path::new("/tmp/My Project.ezdit/project.json")
        );
        assert_eq!(paths.media_dir(), Path::new("/tmp/My Project.ezdit/media"));
        assert_eq!(
            paths.media_path(&AssetId::from("a1"), "mp4"),
            Path::new("/tmp/My Project.ezdit/media/a1.mp4")
        );
    }

    #[test]
    fn storage_errors_convert_to_user_errors() {
        let error = StorageError::MissingMedia {
            asset: "a1".to_owned(),
        };
        let user = UserError::from(error);
        assert!(user.message().contains("Relink") || user.message().contains("missing"));
    }
}
