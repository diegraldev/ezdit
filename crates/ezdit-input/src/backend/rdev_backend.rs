//! `rdev` backend for Windows, macOS and X11.
//!
//! `rdev` reports absolute pointer positions in desktop coordinates. On macOS those are points
//! (logical), not physical pixels, so the recorder passes monitor geometry in the same units.
//!
//! `rdev` 0.5 has no stop handle: its listener blocks on the OS hook. Events are therefore gated
//! by [`Shared`], which drops them and releases the sink as soon as the session stops.

use std::sync::Arc;
use std::thread::{self, JoinHandle};

use ezdit_core::MouseButton;
use rdev::{Button, Event, EventType};

use super::state::Shared;
use crate::keys::{rdev_key, rdev_modifier};
use crate::{InputBackend, InputError, InputEvent, InputSink, PermissionKind, PermissionStatus};

/// Global input through the X RECORD extension, Windows low-level hooks or macOS event taps.
pub struct RdevBackend {
    shared: Arc<Shared>,
    thread: Option<JoinHandle<()>>,
}

impl RdevBackend {
    /// Creates an idle backend; hooks start with [`InputBackend::start`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            shared: Arc::new(Shared::new()),
            thread: None,
        }
    }

    fn spawn_listener(&mut self) -> Result<(), InputError> {
        let thread_finished = self
            .thread
            .as_ref()
            .is_none_or(std::thread::JoinHandle::is_finished);
        if !thread_finished {
            return Ok(());
        }
        if let Some(handle) = self.thread.take() {
            let _ = handle.join();
        }

        let shared = Arc::clone(&self.shared);
        let handle = thread::Builder::new()
            .name("ezdit-rdev-input".to_owned())
            .spawn(move || listen(shared))
            .map_err(|error| InputError::Hook {
                message: format!("could not start the input listener thread: {error}"),
            })?;
        self.thread = Some(handle);
        Ok(())
    }
}

impl Default for RdevBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl InputBackend for RdevBackend {
    fn start_at(&mut self, origin: std::time::Instant, sink: InputSink) -> Result<(), InputError> {
        if self.shared.is_running() {
            return Err(InputError::AlreadyRunning);
        }
        ensure_can_listen()?;
        self.shared.begin(origin, sink);
        if let Err(error) = self.spawn_listener() {
            self.shared.end();
            return Err(error);
        }
        Ok(())
    }

    fn stop(&mut self) -> Result<(), InputError> {
        self.shared.end();
        Ok(())
    }

    fn permissions(&self) -> Vec<(PermissionKind, PermissionStatus)> {
        crate::probe_permissions()
    }

    fn origin(&self) -> Option<std::time::Instant> {
        self.shared.origin()
    }
}

/// Refuses to start when the platform hook is guaranteed to fail, so the caller gets a fix
/// instead of a silent thread that dies later.
fn ensure_can_listen() -> Result<(), InputError> {
    #[cfg(target_os = "macos")]
    {
        for (kind, status) in crate::probe_permissions() {
            if status != PermissionStatus::Granted {
                return Err(InputError::Permission {
                    message: kind.fix().to_owned(),
                });
            }
        }
    }
    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("DISPLAY").is_none() {
            return Err(InputError::Unsupported {
                message: "No X11 display is available; run ezdit inside an X11 session or use the evdev backend on Wayland."
                    .to_owned(),
            });
        }
    }
    Ok(())
}

fn listen(shared: Arc<Shared>) {
    let mut last = (0.0_f64, 0.0_f64);
    let callback_shared = Arc::clone(&shared);
    let result = rdev::listen(move |event| {
        if !callback_shared.is_running() {
            return;
        }
        handle_event(&callback_shared, event, &mut last);
    });
    if let Err(error) = result {
        tracing::error!(?error, "rdev input listener stopped");
        shared.end();
    }
}

fn handle_event(shared: &Shared, event: Event, last: &mut (f64, f64)) {
    match event.event_type {
        EventType::MouseMove { x, y } => {
            *last = (x, y);
            shared.emit(|t| InputEvent::MoveAbs { t, x, y });
        }
        EventType::ButtonPress(button) => {
            if let Some(button) = button_of(button) {
                shared.emit(|t| InputEvent::Down { t, button });
            }
        }
        EventType::ButtonRelease(button) => {
            if let Some(button) = button_of(button) {
                shared.emit(|t| InputEvent::Up { t, button });
            }
        }
        EventType::Wheel { delta_x, delta_y } => {
            // Browser wheel deltas are positive downwards.
            let dx = delta_x as f64;
            let dy = -(delta_y as f64);
            shared.emit(|t| InputEvent::Wheel { t, dx, dy });
        }
        EventType::KeyPress(key) => {
            if let Some(modifier) = rdev_modifier(key) {
                shared.set_modifier(modifier, true);
            }
            if let Some(info) = rdev_key(key) {
                let modifiers = shared.modifiers();
                shared.emit(|t| InputEvent::Key {
                    t,
                    key: info.key.to_owned(),
                    code: info.code.to_owned(),
                    modifiers,
                    down: true,
                });
            }
        }
        EventType::KeyRelease(key) => {
            if let Some(modifier) = rdev_modifier(key) {
                shared.set_modifier(modifier, false);
            }
            if let Some(info) = rdev_key(key) {
                let modifiers = shared.modifiers();
                shared.emit(|t| InputEvent::Key {
                    t,
                    key: info.key.to_owned(),
                    code: info.code.to_owned(),
                    modifiers,
                    down: false,
                });
            }
        }
    }
}

fn button_of(button: Button) -> Option<MouseButton> {
    match button {
        Button::Left => Some(MouseButton::Left),
        Button::Right => Some(MouseButton::Right),
        Button::Middle => Some(MouseButton::Middle),
        Button::Unknown(_) => None,
    }
}
