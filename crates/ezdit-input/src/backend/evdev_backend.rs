//! evdev backend for Linux Wayland.
//!
//! Reads `/dev/input/event*` directly, which needs the user in the `input` group (or a udev rule
//! granting access). Devices are never grabbed: events still reach the compositor, we only
//! observe them. Wayland exposes no global pointer position, so motion arrives as relative
//! deltas and the telemetry stage fuses it with the cursor it sees in captured frames.

use std::io::ErrorKind;
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use evdev::{Device, EventSummary, KeyCode, RelativeAxisCode, SynchronizationCode};
use ezdit_core::MouseButton;

use super::state::Shared;
use crate::keys::{linux_key, linux_modifier};
use crate::{InputBackend, InputError, InputEvent, InputSink, PermissionKind, PermissionStatus};

/// How long an idle read waits before checking whether the session stopped.
const POLL_INTERVAL: Duration = Duration::from_millis(5);

/// Global input through raw evdev devices.
pub struct EvdevBackend {
    shared: Arc<Shared>,
    threads: Vec<JoinHandle<()>>,
}

impl EvdevBackend {
    /// Creates an idle backend; devices open with [`InputBackend::start`].
    #[must_use]
    pub fn new() -> Self {
        Self {
            shared: Arc::new(Shared::new()),
            threads: Vec::new(),
        }
    }
}

impl Default for EvdevBackend {
    fn default() -> Self {
        Self::new()
    }
}

impl InputBackend for EvdevBackend {
    fn start_at(&mut self, origin: Instant, sink: InputSink) -> Result<(), InputError> {
        if self.shared.is_running() {
            return Err(InputError::AlreadyRunning);
        }
        match crate::probe_permissions()
            .into_iter()
            .find(|(kind, _)| *kind == PermissionKind::InputGroup)
        {
            Some((_, PermissionStatus::Granted)) | None => {}
            Some((kind, PermissionStatus::Denied)) => {
                return Err(InputError::Permission {
                    message: kind.fix().to_owned(),
                });
            }
            Some((_, PermissionStatus::Unsupported(message))) => {
                return Err(InputError::Unsupported { message });
            }
            Some((_, PermissionStatus::NotAsked)) => {
                return Err(InputError::Permission {
                    message: PermissionKind::InputGroup.fix().to_owned(),
                });
            }
        }

        let mut pointers = Vec::new();
        let mut keyboards = Vec::new();
        for (path, device) in evdev::enumerate() {
            let name = device.name().unwrap_or("unknown").to_owned();
            let pointer = device.supported_relative_axes().is_some_and(|axes| {
                axes.contains(RelativeAxisCode::REL_X) && axes.contains(RelativeAxisCode::REL_Y)
            }) && device
                .supported_keys()
                .is_some_and(|keys| keys.contains(KeyCode::BTN_LEFT));
            let keyboard = device.supported_keys().is_some_and(|keys| {
                keys.contains(KeyCode::KEY_A)
                    || keys.contains(KeyCode::KEY_Z)
                    || keys.contains(KeyCode::KEY_ENTER)
            });
            if pointer {
                if device.set_nonblocking(true).is_ok() {
                    pointers.push((path, name, device));
                }
            } else if keyboard && device.set_nonblocking(true).is_ok() {
                keyboards.push((path, name, device));
            }
        }

        if pointers.is_empty() {
            return Err(InputError::Hook {
                message: format!(
                    "no readable pointer device was found; {}",
                    PermissionKind::InputGroup.fix()
                ),
            });
        }

        self.shared.begin(origin, sink);
        for (path, name, device) in pointers {
            let shared = Arc::clone(&self.shared);
            let label = format!("ezdit-evdev-pointer-{}", path.display());
            let handle = thread::Builder::new().name(label).spawn(move || {
                tracing::info!(device = %name, path = %path.display(), "evdev pointer opened");
                pointer_loop(device, shared);
            });
            match handle {
                Ok(handle) => self.threads.push(handle),
                Err(error) => {
                    tracing::warn!(%error, "could not start an evdev pointer thread");
                }
            }
        }
        for (path, name, device) in keyboards {
            let shared = Arc::clone(&self.shared);
            let label = format!("ezdit-evdev-keyboard-{}", path.display());
            let handle = thread::Builder::new().name(label).spawn(move || {
                tracing::info!(device = %name, path = %path.display(), "evdev keyboard opened");
                keyboard_loop(device, shared);
            });
            match handle {
                Ok(handle) => self.threads.push(handle),
                Err(error) => {
                    tracing::warn!(%error, "could not start an evdev keyboard thread");
                }
            }
        }
        Ok(())
    }

    fn stop(&mut self) -> Result<(), InputError> {
        self.shared.end();
        for handle in self.threads.drain(..) {
            let _ = handle.join();
        }
        Ok(())
    }

    fn permissions(&self) -> Vec<(PermissionKind, PermissionStatus)> {
        crate::probe_permissions()
    }

    fn origin(&self) -> Option<Instant> {
        self.shared.origin()
    }
}

#[derive(Default)]
struct Motion {
    dx: i64,
    dy: i64,
    wheel: i64,
    horizontal: i64,
    wheel_high_res: i64,
    horizontal_high_res: i64,
}

impl Motion {
    fn flush(&mut self, shared: &Shared) {
        if self.dx != 0 || self.dy != 0 {
            let dx = self.dx as f64;
            let dy = self.dy as f64;
            shared.emit(|t| InputEvent::MoveRel { t, dx, dy });
        }
        let dy = if self.wheel_high_res != 0 {
            -(self.wheel_high_res as f64) / 120.0
        } else {
            -(self.wheel as f64)
        };
        let dx = if self.horizontal_high_res != 0 {
            self.horizontal_high_res as f64 / 120.0
        } else {
            self.horizontal as f64
        };
        if dx != 0.0 || dy != 0.0 {
            shared.emit(|t| InputEvent::Wheel { t, dx, dy });
        }
        *self = Self::default();
    }
}

fn pointer_loop(mut device: Device, shared: Arc<Shared>) {
    let mut motion = Motion::default();
    while shared.is_running() {
        let events = match device.fetch_events() {
            Ok(events) => events,
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                thread::sleep(POLL_INTERVAL);
                continue;
            }
            Err(error) => {
                tracing::warn!(%error, "evdev pointer stopped");
                return;
            }
        };
        for event in events {
            match event.destructure() {
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_X, value) => {
                    motion.dx += i64::from(value);
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_Y, value) => {
                    motion.dy += i64::from(value);
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_WHEEL, value) => {
                    motion.wheel += i64::from(value);
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_HWHEEL, value) => {
                    motion.horizontal += i64::from(value);
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_WHEEL_HI_RES, value) => {
                    motion.wheel_high_res += i64::from(value);
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_HWHEEL_HI_RES, value) => {
                    motion.horizontal_high_res += i64::from(value);
                }
                EventSummary::Key(_, code, value) => {
                    if let Some(button) = button_of(code) {
                        match value {
                            1 => shared.emit(|t| InputEvent::Down { t, button }),
                            0 => shared.emit(|t| InputEvent::Up { t, button }),
                            _ => {}
                        }
                    }
                }
                EventSummary::Synchronization(_, SynchronizationCode::SYN_REPORT, _) => {
                    motion.flush(&shared);
                }
                _ => {}
            }
        }
        motion.flush(&shared);
    }
}

fn keyboard_loop(mut device: Device, shared: Arc<Shared>) {
    while shared.is_running() {
        let events = match device.fetch_events() {
            Ok(events) => events,
            Err(error) if error.kind() == ErrorKind::WouldBlock => {
                thread::sleep(POLL_INTERVAL);
                continue;
            }
            Err(error) => {
                tracing::warn!(%error, "evdev keyboard stopped");
                return;
            }
        };
        for event in events {
            let EventSummary::Key(_, code, value) = event.destructure() else {
                continue;
            };
            if value == 2 {
                // Auto-repeat: only down/up transitions matter.
                continue;
            }
            let down = value == 1;
            if let Some(modifier) = linux_modifier(code) {
                shared.set_modifier(modifier, down);
            }
            if let Some(info) = linux_key(code) {
                let modifiers = shared.modifiers();
                shared.emit(|t| InputEvent::Key {
                    t,
                    key: info.key.to_owned(),
                    code: info.code.to_owned(),
                    modifiers,
                    down,
                });
            }
        }
    }
}

fn button_of(code: KeyCode) -> Option<MouseButton> {
    match code {
        KeyCode::BTN_LEFT => Some(MouseButton::Left),
        KeyCode::BTN_RIGHT => Some(MouseButton::Right),
        KeyCode::BTN_MIDDLE => Some(MouseButton::Middle),
        _ => None,
    }
}
