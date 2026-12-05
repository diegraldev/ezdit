//! End-to-end flows that glue the editor shell to the engines.
//!
//! Shell integration lands here: each module owns the worker hand-off and the one edit that
//! commits the result, so the UI only renders state and forwards intent. Until the shell wires
//! the cards, the flows are exercised by their own headless tests.
//!
//! [`matte`] keeps the preview's webcam alpha caches in step with the project and prepares the
//! offline caches export needs. [`captions`] mixes the audible span, transcribes it and commits
//! the whole caption track as one undo entry. [`recording`] turns a finished recording take into
//! placed assets, auto-zoom, keystroke chips and SFX in one undo entry.

#![allow(dead_code)]

pub mod captions;
pub mod matte;
pub mod recording;
