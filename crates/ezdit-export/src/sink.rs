//! Output destinations: temp files, atomic replacement and cleanup.
//!
//! The browser wrote to OPFS or a `FileSystemFileHandle`. Native export always targets a file, so
//! this module resolves the requested [`ExportTarget`] to a path, writes through a `.part` sibling
//! and renames it into place only after FFmpeg succeeds. A cancel or failure never leaves a
//! half-written file at the destination.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use crate::ExportError;
use crate::ExportTarget;

/// A resolved destination.
#[allow(missing_docs)]
#[derive(Clone, Debug)]
pub struct OutputPlan {
    pub path: PathBuf,
    /// True when the caller owns the file and may delete it via `ExportResult::cleanup`.
    pub temporary: bool,
}

/// Keeps scratch names inside one directory and free of control characters.
#[must_use]
pub fn sanitize_filename(filename: &str) -> String {
    let base = filename.rsplit(['/', '\\']).next().unwrap_or("export.mp4");
    let cleaned: String = base
        .chars()
        .map(|character| {
            if character.is_control() {
                ' '
            } else {
                character
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        "export.mp4".to_owned()
    } else {
        trimmed.to_owned()
    }
}

fn scratch_root(scratch_dir: Option<&Path>) -> PathBuf {
    scratch_dir.map_or_else(
        || std::env::temp_dir().join("ezdit-exports"),
        Path::to_path_buf,
    )
}

/// Resolves the requested target to the final path.
pub fn resolve_output(
    target: Option<&ExportTarget>,
    filename: &str,
    scratch_dir: Option<&Path>,
) -> Result<OutputPlan, ExportError> {
    let filename = sanitize_filename(filename);
    match target.unwrap_or(&ExportTarget::Auto) {
        ExportTarget::File { path } => {
            let path = if path.is_dir() {
                path.join(filename)
            } else {
                path.clone()
            };
            ensure_parent(&path)?;
            Ok(OutputPlan {
                path,
                temporary: false,
            })
        }
        ExportTarget::Bundle {
            filename: requested,
            keep_file,
        } => {
            let name = sanitize_filename(requested.as_deref().unwrap_or(&filename));
            let path = scratch_root(scratch_dir).join(name);
            ensure_parent(&path)?;
            Ok(OutputPlan {
                path,
                temporary: !keep_file,
            })
        }
        ExportTarget::Memory => Ok(OutputPlan {
            path: temporary_output(scratch_dir, &filename),
            temporary: true,
        }),
        ExportTarget::Auto => Ok(OutputPlan {
            path: temporary_output(scratch_dir, &filename),
            temporary: true,
        }),
    }
}

fn ensure_parent(path: &Path) -> Result<(), ExportError> {
    let Some(parent) = path.parent() else {
        return Ok(());
    };
    if parent.as_os_str().is_empty() {
        return Ok(());
    }
    std::fs::create_dir_all(parent).map_err(|error| ExportError::Write {
        path: parent.display().to_string(),
        message: error.to_string(),
    })
}

fn temporary_output(scratch_dir: Option<&Path>, filename: &str) -> PathBuf {
    let root = scratch_root(scratch_dir);
    root.join(unique_name(&root, filename))
}

/// A unique scratch path inside `directory`, preserving `filename`'s extension.
#[must_use]
pub fn temporary_path(directory: &Path, prefix: &str, extension: &str) -> PathBuf {
    directory.join(unique_name(directory, &format!("{prefix}.{extension}")))
}

fn unique_name(directory: &Path, filename: &str) -> String {
    let _ = std::fs::create_dir_all(directory);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_nanos())
        .unwrap_or(0);
    let stem = filename.rsplit_once('.').map_or(filename, |(stem, _)| stem);
    let extension = filename
        .rsplit_once('.')
        .map_or("mp4", |(_, extension)| extension);
    format!("{stem}-{}-{nanos}.{extension}", std::process::id())
}

/// The sibling FFmpeg writes to before the atomic rename.
#[must_use]
pub fn part_path(final_path: &Path) -> PathBuf {
    let directory = final_path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
        .map_or_else(|| PathBuf::from("."), Path::to_path_buf);
    let name = final_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("export.mp4");
    temporary_path(&directory, &format!("{name}.part"), "tmp")
}

/// Replaces `final_path` with `part_path`.
pub fn atomic_replace(part_path: &Path, final_path: &Path) -> Result<(), ExportError> {
    match std::fs::rename(part_path, final_path) {
        Ok(()) => Ok(()),
        Err(error) => {
            // Windows refuses to rename over an existing file.
            if final_path.exists() {
                std::fs::remove_file(final_path).map_err(|remove_error| ExportError::Write {
                    path: final_path.display().to_string(),
                    message: remove_error.to_string(),
                })?;
                std::fs::rename(part_path, final_path).map_err(|rename_error| ExportError::Write {
                    path: final_path.display().to_string(),
                    message: rename_error.to_string(),
                })
            } else {
                Err(ExportError::Write {
                    path: final_path.display().to_string(),
                    message: error.to_string(),
                })
            }
        }
    }
}

/// Deletes a scratch file, ignoring a file that is already gone.
pub fn remove_quiet(path: &Path) {
    match std::fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            tracing::warn!(%error, path = %path.display(), "could not remove export scratch file")
        }
    }
}

#[cfg(test)]
mod tests {
    #![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

    use super::*;

    #[test]
    fn filenames_cannot_escape_their_directory() {
        assert_eq!(sanitize_filename("../../evil.mp4"), "evil.mp4");
        assert_eq!(sanitize_filename("a\u{0}b.mp4"), "a b.mp4");
        assert_eq!(sanitize_filename("..."), "export.mp4");
    }

    #[test]
    fn file_targets_are_not_temporary() {
        let directory = std::env::temp_dir();
        let path = directory.join("ezdit-sink-test.mp4");
        let plan = resolve_output(
            Some(&ExportTarget::File { path: path.clone() }),
            "x.mp4",
            None,
        )
        .expect("resolve");
        assert_eq!(plan.path, path);
        assert!(!plan.temporary);
    }

    #[test]
    fn auto_targets_are_temporary_and_unique() {
        let directory = std::env::temp_dir().join("ezdit-sink-tests");
        let first =
            resolve_output(Some(&ExportTarget::Auto), "clip.mp4", Some(&directory)).expect("first");
        let second = resolve_output(Some(&ExportTarget::Auto), "clip.mp4", Some(&directory))
            .expect("second");
        assert!(first.temporary);
        assert_ne!(first.path, second.path);
        remove_quiet(&first.path);
    }

    #[test]
    fn part_path_stays_next_to_the_destination() {
        let directory = std::env::temp_dir().join("ezdit-sink-parts");
        std::fs::create_dir_all(&directory).expect("create");
        let final_path = directory.join("out.mp4");
        let part = part_path(&final_path);
        assert_eq!(part.parent(), final_path.parent());
        assert_ne!(part, final_path);
        remove_quiet(&part);
    }
}
