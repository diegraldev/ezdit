//! S2-M spike library: ScreenCaptureKit capture on macOS, plus the
//! platform-independent MP4 fragmentation and A/V drift checks that make the
//! verdict testable on Linux.
//!
//! The binary (`src/main.rs`) is a thin wrapper so the same modules are unit
//! tested on every OS.

#![cfg_attr(not(target_os = "macos"), forbid(unsafe_code))]
#![cfg_attr(test, allow(clippy::unwrap_used, clippy::expect_used, clippy::panic))]

pub mod cli;
pub mod fragment;
#[cfg(target_os = "macos")]
pub mod macos;
pub mod metrics;
pub mod plan;
pub mod report;
