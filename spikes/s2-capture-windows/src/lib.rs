//! Spike S2-W: Windows screen capture, system audio and a capture-excluded HUD.
//!
//! The crate is split so the parts that can be reasoned about without hardware
//! (config parsing, A/V drift accounting, fragmented-MP4 inspection) are plain
//! portable Rust with unit tests, while everything that talks to Win32 lives
//! behind `cfg(target_os = "windows")`. That keeps `cargo test` green on Linux
//! and on the Windows CI runner.
//!
//! This is throwaway code: it exists to answer the questions in task T0.4, not
//! to become production capture code.
#![cfg_attr(
    test,
    allow(
        clippy::unwrap_used,
        clippy::expect_used,
        clippy::panic,
        clippy::indexing_slicing
    )
)]

pub mod avsync;
pub mod config;
pub mod frame;
pub mod inspect;
pub mod mixdown;
pub mod mp4probe;
pub mod pcm;

#[cfg(feature = "ffmpeg")]
pub mod encode;
#[cfg(windows)]
pub mod hud;
#[cfg(feature = "ffmpeg")]
pub mod pipeline;
#[cfg(all(not(windows), feature = "ffmpeg"))]
mod platform_stub;
#[cfg(all(not(windows), feature = "ffmpeg"))]
pub use platform_stub::{hud, wasapi, wgc};
#[cfg(windows)]
pub mod wasapi;
#[cfg(windows)]
pub mod wgc;

use thiserror::Error;

/// Everything that can stop a recording run.
#[derive(Debug, Error)]
pub enum SpikeError {
    /// A command-line value was not understood.
    #[error("{0}")]
    Config(#[from] config::ConfigError),
    /// A Win32/WinRT call failed.
    #[cfg(windows)]
    #[error("Windows call `{call}` failed: {source}")]
    Windows {
        /// Name of the failing API.
        call: &'static str,
        /// Underlying HRESULT error.
        #[source]
        source: windows::core::Error,
    },
    /// No display, no audio endpoint or no hardware encoder was usable.
    #[error("{0}")]
    Unavailable(String),
    /// An encoder or muxer rejected the stream.
    #[cfg(feature = "ffmpeg")]
    #[error("FFmpeg failed while {context}: {source}")]
    Ffmpeg {
        /// Stage of the pipeline that failed.
        context: &'static str,
        /// FFmpeg's own error.
        #[source]
        source: ffmpeg_next::Error,
    },
    /// Reading or writing a file failed.
    #[error("Cannot {action} `{path}`: {source}")]
    Io {
        /// Verb describing the failed operation.
        action: &'static str,
        /// Path involved.
        path: String,
        /// OS error.
        #[source]
        source: std::io::Error,
    },
}

impl SpikeError {
    /// Wrap a Win32 result with the call name for a readable message.
    #[cfg(windows)]
    pub fn win(call: &'static str, source: windows::core::Error) -> Self {
        Self::Windows { call, source }
    }

    /// Wrap an I/O result with the verb and path for a readable message.
    pub fn io(action: &'static str, path: impl Into<String>, source: std::io::Error) -> Self {
        Self::Io {
            action,
            path: path.into(),
            source,
        }
    }
}

/// Convenient result alias for the spike.
pub type Result<T> = std::result::Result<T, SpikeError>;
