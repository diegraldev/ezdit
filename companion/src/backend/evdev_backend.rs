//! evdev backend for Linux Wayland.
//!
//! Reads `/dev/input/event*` directly. Requires the user to be in the `input`
//! group (or a udev rule granting access). We never grab the device: events
//! still reach the compositor, we only observe them.

use std::sync::Arc;

use evdev::{Device, EventSummary, KeyCode, RelativeAxisCode, SynchronizationCode};

use crate::hub::{Hub, ModifierState};
use crate::keys::{linux_key, linux_modifier};
use crate::protocol::{MouseButton, WireEvent};

pub fn spawn(hub: Arc<Hub>) -> Result<(), String> {
    let modifiers = Arc::new(ModifierState::default());
    let mut pointers = 0usize;
    let mut keyboards = 0usize;
    let mut opened = 0usize;

    for (path, raw) in evdev::enumerate() {
        opened += 1;
        let name = raw.name().unwrap_or("unknown").to_string();
        let pointer = raw
            .supported_relative_axes()
            .map(|axes| {
                axes.contains(RelativeAxisCode::REL_X) && axes.contains(RelativeAxisCode::REL_Y)
            })
            .unwrap_or(false)
            && raw
                .supported_keys()
                .map(|keys| keys.contains(KeyCode::BTN_LEFT))
                .unwrap_or(false);
        let keyboard = raw
            .supported_keys()
            .map(|keys| {
                keys.contains(KeyCode::KEY_A)
                    || keys.contains(KeyCode::KEY_Z)
                    || keys.contains(KeyCode::KEY_ENTER)
            })
            .unwrap_or(false);
        if pointer {
            pointers += 1;
            let device = match Device::open(&path) {
                Ok(device) => device,
                Err(error) => {
                    eprintln!("cannot open {}: {error}", path.display());
                    continue;
                }
            };
            let hub = hub.clone();
            std::thread::Builder::new()
                .name(format!("evdev-pointer-{pointers}"))
                .spawn(move || pointer_loop(device, path, name, hub))
                .map_err(|error| error.to_string())?;
        } else if keyboard {
            keyboards += 1;
            let device = match Device::open(&path) {
                Ok(device) => device,
                Err(error) => {
                    eprintln!("cannot open {}: {error}", path.display());
                    continue;
                }
            };
            let hub = hub.clone();
            let modifiers = modifiers.clone();
            std::thread::Builder::new()
                .name(format!("evdev-keyboard-{keyboards}"))
                .spawn(move || keyboard_loop(device, path, name, hub, modifiers))
                .map_err(|error| error.to_string())?;
        }
    }

    if pointers == 0 {
        return Err(format!(
            "found {opened} readable devices but no pointer (need /dev/input access; \
             run `sudo usermod -aG input $USER` and log back in)"
        ));
    }
    println!(
        "input: {pointers} pointer(s), {keyboards} keyboard(s) via evdev{}",
        if keyboards == 0 {
            " (keys unavailable)"
        } else {
            ""
        }
    );
    Ok(())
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
    fn flush(&mut self, hub: &Hub) {
        let t = hub.now();
        if self.dx != 0 || self.dy != 0 {
            hub.publish(WireEvent::Rel {
                t,
                dx: self.dx as f64,
                dy: self.dy as f64,
            });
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
            hub.publish(WireEvent::Wheel {
                t,
                dx,
                dy,
                x: None,
                y: None,
            });
        }
        *self = Motion::default();
    }
}

fn pointer_loop(mut device: Device, path: std::path::PathBuf, name: String, hub: Arc<Hub>) {
    println!("  pointer: {name} ({})", path.display());
    let mut motion = Motion::default();
    loop {
        let events = match device.fetch_events() {
            Ok(events) => events,
            Err(error) => {
                eprintln!("pointer {name} stopped: {error}");
                return;
            }
        };
        for event in events {
            match event.destructure() {
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_X, value) => {
                    motion.dx += value as i64;
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_Y, value) => {
                    motion.dy += value as i64;
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_WHEEL, value) => {
                    motion.wheel += value as i64;
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_HWHEEL, value) => {
                    motion.horizontal += value as i64;
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_WHEEL_HI_RES, value) => {
                    motion.wheel_high_res += value as i64;
                }
                EventSummary::RelativeAxis(_, RelativeAxisCode::REL_HWHEEL_HI_RES, value) => {
                    motion.horizontal_high_res += value as i64;
                }
                EventSummary::Key(_, code, value) => {
                    if let Some(button) = button_of(code) {
                        let t = hub.now();
                        if value == 1 {
                            hub.publish(WireEvent::Down {
                                t,
                                button,
                                x: None,
                                y: None,
                            });
                        } else if value == 0 {
                            hub.publish(WireEvent::Up {
                                t,
                                button,
                                x: None,
                                y: None,
                            });
                        }
                    }
                }
                EventSummary::Synchronization(_, SynchronizationCode::SYN_REPORT, _) => {
                    motion.flush(&hub);
                }
                _ => {}
            }
        }
        motion.flush(&hub);
    }
}

fn keyboard_loop(
    mut device: Device,
    path: std::path::PathBuf,
    name: String,
    hub: Arc<Hub>,
    modifiers: Arc<ModifierState>,
) {
    println!("  keyboard: {name} ({})", path.display());
    loop {
        let events = match device.fetch_events() {
            Ok(events) => events,
            Err(error) => {
                eprintln!("keyboard {name} stopped: {error}");
                return;
            }
        };
        for event in events {
            let EventSummary::Key(_, code, value) = event.destructure() else {
                continue;
            };
            if value == 2 {
                continue; // auto-repeat; only down/up transitions matter
            }
            let down = value == 1;
            if let Some(modifier) = linux_modifier(code) {
                modifiers.set(modifier, down);
            }
            if let Some(info) = linux_key(code) {
                let t = hub.now();
                hub.publish(WireEvent::Key {
                    t,
                    key: info.key.to_string(),
                    code: info.code.to_string(),
                    modifiers: modifiers.snapshot(),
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
