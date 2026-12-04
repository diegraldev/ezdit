//! A Linux-only single-instance guard.
//!
//! The small panel can be closed even on a Wayland desktop where the tray host
//! is missing, so a second launch is the reliable way back: the second process
//! asks the running instance to show its panel and exits instead of starting
//! another server.

use std::fs;
use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::PathBuf;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use crate::gui::Controller;

pub struct Guard {
    path: PathBuf,
}

impl Drop for Guard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

/// Returns `None` when another instance is already running (its panel was asked
/// to show). Returns a guard plus the listener for the first instance.
pub fn claim() -> Result<Option<(Guard, UnixListener)>, String> {
    let path = socket_path();
    if let Ok(mut stream) = UnixStream::connect(&path) {
        stream
            .write_all(b"show\n")
            .map_err(|error| format!("cannot ask the running companion to show: {error}"))?;
        return Ok(None);
    }

    // A stale socket is left behind if the previous process was killed. A
    // failed connect means nobody is listening on it.
    let _ = fs::remove_file(&path);
    let listener = UnixListener::bind(&path)
        .map_err(|error| format!("cannot create {}: {error}", path.display()))?;
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
    }
    Ok(Some((Guard { path }, listener)))
}

pub fn spawn_listener(listener: UnixListener, controller: Arc<Controller>) {
    thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(mut stream) = stream else {
                continue;
            };
            let _ = stream.set_read_timeout(Some(Duration::from_secs(1)));
            let mut buffer = [0u8; 16];
            let count = stream.read(&mut buffer).unwrap_or(0);
            if buffer[..count].starts_with(b"show") {
                controller.show();
            }
        }
    });
}

fn socket_path() -> PathBuf {
    if let Some(runtime) = std::env::var_os("XDG_RUNTIME_DIR") {
        if !runtime.is_empty() {
            return PathBuf::from(runtime).join("ezdit-companion.sock");
        }
    }
    let user: String = std::env::var("USER")
        .unwrap_or_else(|_| "user".into())
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    std::env::temp_dir().join(format!("ezdit-companion-{user}.sock"))
}
