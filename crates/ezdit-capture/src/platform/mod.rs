//! Per-OS capture backends.
//!
//! Every backend implements [`crate::CaptureBackend`]; the recording session, encode pipeline and
//! file writers are shared. A backend must never block the UI thread on decoding, so frames and
//! audio blocks are pushed into sinks from the platform's own callback queue or a worker thread.
//!
//! The `macos` module keeps its pure parts (surface ids, capture plan, pixel and PCM conversion)
//! compiled on every platform so they stay unit-tested in Linux CI; only the FFI layer is gated by
//! `target_os = "macos"`.

#[cfg(target_os = "linux")]
pub mod linux;
pub mod macos;
