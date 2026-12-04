//! rdev backend for Windows, macOS and X11.
//!
//! rdev reports absolute pointer positions in desktop coordinates. On macOS
//! those are points (logical), not physical pixels: pass monitor geometry in
//! the same units to the PWA.

use std::sync::Arc;

use rdev::{Button, EventType};

use crate::hub::{Hub, ModifierState};
use crate::keys::{rdev_key, rdev_modifier};
use crate::protocol::{MouseButton, WireEvent};

pub fn spawn(hub: Arc<Hub>) -> Result<(), String> {
    std::thread::Builder::new()
        .name("rdev".into())
        .spawn(move || {
            let modifiers = Arc::new(ModifierState::default());
            let mut last = (0.0f64, 0.0f64);
            let result = rdev::listen(move |event| {
                let t = hub.now();
                match event.event_type {
                    EventType::MouseMove { x, y } => {
                        last = (x, y);
                        hub.publish(WireEvent::Move { t, x, y });
                    }
                    EventType::ButtonPress(button) => {
                        if let Some(button) = button_of(button) {
                            hub.publish(WireEvent::Down {
                                t,
                                button,
                                x: Some(last.0),
                                y: Some(last.1),
                            });
                        }
                    }
                    EventType::ButtonRelease(button) => {
                        if let Some(button) = button_of(button) {
                            hub.publish(WireEvent::Up {
                                t,
                                button,
                                x: Some(last.0),
                                y: Some(last.1),
                            });
                        }
                    }
                    EventType::Wheel { delta_x, delta_y } => {
                        // Browser wheel deltas are positive downwards.
                        hub.publish(WireEvent::Wheel {
                            t,
                            dx: delta_x as f64,
                            dy: -(delta_y as f64),
                            x: Some(last.0),
                            y: Some(last.1),
                        });
                    }
                    EventType::KeyPress(key) => {
                        if let Some(modifier) = rdev_modifier(key) {
                            modifiers.set(modifier, true);
                        }
                        if let Some(info) = rdev_key(key) {
                            hub.publish(WireEvent::Key {
                                t,
                                key: info.key.to_string(),
                                code: info.code.to_string(),
                                modifiers: modifiers.snapshot(),
                                down: true,
                            });
                        }
                    }
                    EventType::KeyRelease(key) => {
                        if let Some(modifier) = rdev_modifier(key) {
                            modifiers.set(modifier, false);
                        }
                        if let Some(info) = rdev_key(key) {
                            hub.publish(WireEvent::Key {
                                t,
                                key: info.key.to_string(),
                                code: info.code.to_string(),
                                modifiers: modifiers.snapshot(),
                                down: false,
                            });
                        }
                    }
                }
            });
            if let Err(error) = result {
                eprintln!("rdev listener stopped: {error:?}");
                #[cfg(target_os = "macos")]
                eprintln!(
                    "grant Accessibility permission to ezdit-companion in \
                     System Settings → Privacy & Security → Accessibility"
                );
            }
        })
        .map_err(|error| error.to_string())?;

    // rdev does not expose a per-display list; the PWA is given the captured
    // monitor geometry by the recorder.
    println!("input: rdev (absolute cursor position)");
    Ok(())
}

fn button_of(button: Button) -> Option<MouseButton> {
    match button {
        Button::Left => Some(MouseButton::Left),
        Button::Right => Some(MouseButton::Right),
        Button::Middle => Some(MouseButton::Middle),
        Button::Unknown(_) => None,
    }
}
