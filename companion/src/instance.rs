//! Cross-platform single-instance lock for the Windows and macOS tray builds.
//!
//! The Linux build uses a Unix socket so a second launch can also re-open the
//! panel. On Windows and macOS there is no panel to re-open, so a plain file
//! lock is enough to avoid a second tray icon and a second server.

use std::fs::{self, File, OpenOptions};
use std::path::PathBuf;

use fs2::FileExt;

pub struct InstanceLock {
    _file: File,
}

/// `Ok(None)` means another instance already owns the lock.
pub fn acquire() -> Result<Option<InstanceLock>, String> {
    let Some(dir) = crate::token::config_dir() else {
        return Ok(None);
    };
    fs::create_dir_all(&dir)
        .map_err(|error| format!("cannot create {}: {error}", dir.display()))?;
    let path = dir.join("instance.lock");
    let file = open_lock_file(&path)
        .map_err(|error| format!("cannot open {}: {error}", path.display()))?;
    match file.try_lock_exclusive() {
        Ok(()) => Ok(Some(InstanceLock { _file: file })),
        Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => Ok(None),
        Err(error) => Err(format!("cannot lock {}: {error}", path.display())),
    }
}

fn open_lock_file(path: &PathBuf) -> std::io::Result<File> {
    let mut options = OpenOptions::new();
    options.create(true).read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    options.open(path)
}
