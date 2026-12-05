//! macOS capture: ScreenCaptureKit for the screen and system audio, nokhwa for the webcam.
//!
//! The pure helpers in [`plan`], [`surfaces`], [`pixel`] and [`audio`] build on every platform so
//! they are covered by the Linux test run; everything that talks to Objective-C is behind
//! `target_os = "macos"` and is only type-checked by the macOS CI job.
//!
//! This module is the one place in the crate allowed to use `unsafe`: the crate root denies
//! `unsafe_code`, and the FFI shims below opt in with `#![allow(unsafe_code)]`.

#![allow(unsafe_code)]

pub mod audio;
pub mod pixel;
pub mod plan;
pub mod surfaces;

#[cfg(target_os = "macos")]
mod backend;
#[cfg(target_os = "macos")]
mod content;
#[cfg(target_os = "macos")]
mod output;
#[cfg(target_os = "macos")]
pub mod permissions;
#[cfg(target_os = "macos")]
mod stream;

#[cfg(target_os = "macos")]
pub use backend::{MacCaptureBackend, backend};
#[cfg(target_os = "macos")]
pub use permissions::{
    Permission, camera_permission, macos_major_version, microphone_permission,
    request_screen_recording, screen_recording_permission,
};
