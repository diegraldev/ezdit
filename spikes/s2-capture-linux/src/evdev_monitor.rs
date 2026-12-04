//! evdev click monitor: pressed mouse buttons with timestamps and device names.
//!
//! Requires membership in the `input` group (checked by `probe`). Polling with
//! `O_NONBLOCK` is enough for a spike; production will use epoll/tokio.

use std::io::ErrorKind;
use std::time::{Duration, Instant};

use anyhow::Result;
use evdev::{Device, EventType, KeyCode};

use crate::Click;

pub fn monitor(seconds: u64, epoch: Option<Instant>) -> Result<Vec<Click>> {
    let epoch = epoch.unwrap_or_else(Instant::now);
    let deadline = epoch + Duration::from_secs(seconds);
    let mut clicks = Vec::new();
    let mut devices: Vec<(String, Device)> = Vec::new();

    for (path, device) in evdev::enumerate() {
        if !device.supported_events().contains(EventType::KEY) {
            continue;
        }
        let name = device.name().unwrap_or("unnamed").to_string();
        if name.contains("ezdit-spike") {
            continue;
        }
        if let Err(err) = device.set_nonblocking(true) {
            tracing::warn!("{path:?}: set_nonblocking: {err}");
            continue;
        }
        devices.push((name, device));
    }

    tracing::info!(
        "evdev: monitoring {} keyboard/button devices",
        devices.len()
    );

    while Instant::now() < deadline {
        for (name, device) in &mut devices {
            match device.fetch_events() {
                Ok(events) => {
                    for event in events {
                        if event.event_type() != EventType::KEY || event.value() != 1 {
                            continue;
                        }
                        let Some(button) = button_name(event.code()) else {
                            continue;
                        };
                        clicks.push(Click {
                            t_ms: epoch.elapsed().as_millis() as u64,
                            button: button.to_string(),
                            device: name.clone(),
                        });
                    }
                }
                Err(err) if err.kind() == ErrorKind::WouldBlock => {}
                Err(err) => tracing::debug!("{name}: fetch_events: {err}"),
            }
        }
        std::thread::sleep(Duration::from_millis(2));
    }

    Ok(clicks)
}

fn button_name(code: u16) -> Option<&'static str> {
    match KeyCode(code) {
        KeyCode::BTN_LEFT => Some("left"),
        KeyCode::BTN_RIGHT => Some("right"),
        KeyCode::BTN_MIDDLE => Some("middle"),
        KeyCode::BTN_SIDE => Some("side"),
        KeyCode::BTN_EXTRA => Some("extra"),
        _ => None,
    }
}
