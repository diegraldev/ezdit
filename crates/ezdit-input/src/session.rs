//! Recording-scoped input capture.
//!
//! Hooks exist only between [`InputSession::start`] and [`InputSession::stop`]. A single sink
//! runs on a forwarder thread so a failed preferred backend can fall back to the other one
//! without losing the caller's callback.

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use crate::backend;
use crate::{InputBackend, InputError, InputEvent, InputSink, PermissionKind, PermissionStatus};

/// How often the forwarder checks whether the session stopped while no events arrive.
const FORWARD_POLL: Duration = Duration::from_millis(25);

/// Global input capture bounded to one recording session.
///
/// Timestamps are seconds since [`InputSession::origin`], which is the instant passed to
/// [`InputSession::start_at`]. The recorder passes the same instant as its frame clock so input
/// and video share one monotonic time base.
pub struct InputSession {
    backend: Option<Box<dyn InputBackend>>,
    origin: Option<Instant>,
    forwarder: Option<Forwarder>,
}

impl InputSession {
    /// Creates an idle session.
    #[must_use]
    pub fn new() -> Self {
        Self {
            backend: None,
            origin: None,
            forwarder: None,
        }
    }

    /// Starts capture with timestamps relative to now.
    pub fn start(&mut self, sink: InputSink) -> Result<(), InputError> {
        self.start_at(Instant::now(), sink)
    }

    /// Starts capture with timestamps relative to `origin`.
    ///
    /// `origin` must be the recording clock's start so input events and frames align.
    pub fn start_at(&mut self, origin: Instant, sink: InputSink) -> Result<(), InputError> {
        if self.backend.is_some() {
            return Err(InputError::AlreadyRunning);
        }

        let (sender, receiver) = mpsc::channel();
        let running = Arc::new(AtomicBool::new(true));
        let forward_running = Arc::clone(&running);
        let handle = thread::Builder::new()
            .name("ezdit-input-forward".to_owned())
            .spawn(move || forward(receiver, sink, &forward_running))
            .map_err(|error| InputError::Hook {
                message: format!("could not start the input forwarder: {error}"),
            })?;

        let mut last_error = None;
        for factory in backend::candidates() {
            let mut candidate = factory();
            let sender = sender.clone();
            let candidate_sink: InputSink = Box::new(move |event| {
                // The forwarder may already be gone during shutdown; dropping is correct.
                let _ = sender.send(event);
            });
            match candidate.start_at(origin, candidate_sink) {
                Ok(()) => {
                    tracing::info!(
                        backend = std::any::type_name_of_val(candidate.as_ref()),
                        "global input capture started"
                    );
                    self.backend = Some(candidate);
                    self.origin = Some(origin);
                    self.forwarder = Some(Forwarder {
                        running,
                        handle: Some(handle),
                    });
                    return Ok(());
                }
                Err(error) => {
                    tracing::warn!(%error, "input backend unavailable");
                    last_error = Some(error);
                }
            }
        }

        running.store(false, Ordering::Release);
        drop(sender);
        let _ = handle.join();
        Err(last_error.unwrap_or(InputError::Unsupported {
            message: "This platform has no global input backend.".to_owned(),
        }))
    }

    /// Stops capture and releases the hooks.
    pub fn stop(&mut self) {
        if let Some(mut backend) = self.backend.take()
            && let Err(error) = backend.stop()
        {
            tracing::warn!(%error, "stopping the input backend failed");
        }
        self.origin = None;
        if let Some(forwarder) = self.forwarder.take() {
            forwarder.stop();
        }
    }

    /// Returns `true` while a recording session holds the hooks.
    #[must_use]
    pub fn is_active(&self) -> bool {
        self.backend.is_some()
    }

    /// The instant input timestamps are measured from, available after a successful start.
    #[must_use]
    pub fn origin(&self) -> Option<Instant> {
        self.origin
    }

    /// Permission state for the active backend, or the platform probes when idle.
    #[must_use]
    pub fn permissions(&self) -> Vec<(PermissionKind, PermissionStatus)> {
        self.backend
            .as_ref()
            .map_or_else(crate::probe_permissions, |backend| backend.permissions())
    }
}

impl Default for InputSession {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for InputSession {
    fn drop(&mut self) {
        self.stop();
    }
}

struct Forwarder {
    running: Arc<AtomicBool>,
    handle: Option<JoinHandle<()>>,
}

impl Forwarder {
    fn stop(mut self) {
        self.running.store(false, Ordering::Release);
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
    }
}

fn forward(receiver: Receiver<InputEvent>, mut sink: InputSink, running: &AtomicBool) {
    while running.load(Ordering::Acquire) {
        match receiver.recv_timeout(FORWARD_POLL) {
            Ok(event) => sink(event),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => break,
        }
    }
}
