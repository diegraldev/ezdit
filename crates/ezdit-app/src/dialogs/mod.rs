//! The application's modal cards.
//!
//! Each dialog is a presentational view over plain state, in the same spirit as [`crate::ui`]:
//! the shell owns the data, passes handlers, and answers the messages that need I/O (encoding,
//! transcription, microphone capture, native file pickers). Keeping the phase transitions in the
//! state types lets the headless tree tests drive exactly the states the workers produce.
//!
//! Cards are intentionally not wired into [`crate::app`] yet; the shell integration lands with
//! the flows cards (T4.2/T4.3). Until then the module is a design-system catalog and every public
//! item is exercised by its own tests.

#![allow(dead_code)]

pub mod captions;
pub mod cheatsheet;
mod common;
pub mod export;
pub mod model_status;
pub mod settings;
pub mod voiceover;
