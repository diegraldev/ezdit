//! Minimal uinput pointer for driving the portal picker in this headless spike.
//! Not part of the capture design; the app never synthesises input.

use std::thread::sleep;
use std::time::Duration;

use anyhow::{Context, Result};
use evdev::{
    AbsInfo, AbsoluteAxisCode, AttributeSet, EventType, InputEvent, KeyCode, UinputAbsSetup,
    uinput::VirtualDevice,
};

pub fn click(x: u16, y: u16) -> Result<()> {
    let range = AbsInfo::new(0, 0, 65535, 0, 0, 0);
    let mut device = VirtualDevice::builder()?
        .name("ezdit-spike-pointer")
        .with_keys(&AttributeSet::from_iter([KeyCode::BTN_LEFT]))?
        .with_absolute_axis(&UinputAbsSetup::new(AbsoluteAxisCode::ABS_X, range))?
        .with_absolute_axis(&UinputAbsSetup::new(AbsoluteAxisCode::ABS_Y, range))?
        .build()
        .context("creating uinput pointer (needs write access to /dev/uinput)")?;

    // The compositor ignores input until the new device settles.
    sleep(Duration::from_millis(150));
    let ax = (u32::from(x) * 65535 / 1920) as i32;
    let ay = (u32::from(y) * 65535 / 1080) as i32;
    device.emit(&[
        InputEvent::new_now(EventType::ABSOLUTE.0, AbsoluteAxisCode::ABS_X.0, ax),
        InputEvent::new_now(EventType::ABSOLUTE.0, AbsoluteAxisCode::ABS_Y.0, ay),
        InputEvent::new_now(EventType::SYNCHRONIZATION.0, 0, 0),
    ])?;
    sleep(Duration::from_millis(100));
    device.emit(&[
        InputEvent::new_now(EventType::KEY.0, KeyCode::BTN_LEFT.0, 1),
        InputEvent::new_now(EventType::SYNCHRONIZATION.0, 0, 0),
    ])?;
    sleep(Duration::from_millis(80));
    device.emit(&[
        InputEvent::new_now(EventType::KEY.0, KeyCode::BTN_LEFT.0, 0),
        InputEvent::new_now(EventType::SYNCHRONIZATION.0, 0, 0),
    ])?;
    sleep(Duration::from_millis(200));
    Ok(())
}

/// Move the pointer in a circle to generate screen damage and cursor metadata.
pub fn wiggle(seconds: u64) -> Result<()> {
    let range = AbsInfo::new(0, 0, 65535, 0, 0, 0);
    let mut device = VirtualDevice::builder()?
        .name("ezdit-spike-pointer")
        .with_keys(&AttributeSet::from_iter([KeyCode::BTN_LEFT]))?
        .with_absolute_axis(&UinputAbsSetup::new(AbsoluteAxisCode::ABS_X, range))?
        .with_absolute_axis(&UinputAbsSetup::new(AbsoluteAxisCode::ABS_Y, range))?
        .build()
        .context("creating uinput pointer (needs write access to /dev/uinput)")?;
    sleep(Duration::from_millis(150));

    let start = std::time::Instant::now();
    let mut angle = 0.0f64;
    while start.elapsed() < Duration::from_secs(seconds) {
        let x = 960.0 + 600.0 * angle.cos();
        let y = 540.0 + 300.0 * angle.sin();
        let ax = (x * 65535.0 / 1920.0) as i32;
        let ay = (y * 65535.0 / 1080.0) as i32;
        device.emit(&[
            InputEvent::new_now(EventType::ABSOLUTE.0, AbsoluteAxisCode::ABS_X.0, ax),
            InputEvent::new_now(EventType::ABSOLUTE.0, AbsoluteAxisCode::ABS_Y.0, ay),
            InputEvent::new_now(EventType::SYNCHRONIZATION.0, 0, 0),
        ])?;
        angle += 0.06;
        sleep(Duration::from_millis(16));
    }
    Ok(())
}
