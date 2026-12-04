//! State shared between a backend handle and its listener threads.

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::Instant;

use ezdit_core::KeyModifiers;

use crate::keys::Modifier;
use crate::{InputEvent, InputSink};

const CTRL: u8 = 1 << 0;
const SHIFT: u8 = 1 << 1;
const ALT: u8 = 1 << 2;
const META: u8 = 1 << 3;

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    match mutex.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

/// The gate every listener thread goes through.
///
/// Events are dropped unless a session has installed a sink, which is what keeps the hooks
/// inactive outside a recording session even when the OS listener thread outlives `stop`.
pub(crate) struct Shared {
    running: AtomicBool,
    sink: Mutex<Option<InputSink>>,
    origin: Mutex<Option<Instant>>,
    modifiers: AtomicU8,
}

impl Shared {
    /// Creates an idle gate.
    pub(crate) fn new() -> Self {
        Self {
            running: AtomicBool::new(false),
            sink: Mutex::new(None),
            origin: Mutex::new(None),
            modifiers: AtomicU8::new(0),
        }
    }

    /// Opens the gate, stamping events in seconds since `origin`.
    pub(crate) fn begin(&self, origin: Instant, sink: InputSink) {
        *lock(&self.sink) = Some(sink);
        *lock(&self.origin) = Some(origin);
        self.modifiers.store(0, Ordering::Relaxed);
        self.running.store(true, Ordering::Release);
    }

    /// Closes the gate and drops the sink.
    pub(crate) fn end(&self) {
        self.running.store(false, Ordering::Release);
        *lock(&self.sink) = None;
        *lock(&self.origin) = None;
    }

    /// Returns `true` while a session is recording.
    pub(crate) fn is_running(&self) -> bool {
        self.running.load(Ordering::Acquire)
    }

    /// The instant timestamps are measured from.
    pub(crate) fn origin(&self) -> Option<Instant> {
        *lock(&self.origin)
    }

    /// Seconds since the session origin.
    pub(crate) fn now(&self) -> f64 {
        self.origin()
            .map_or(0.0, |origin| origin.elapsed().as_secs_f64())
    }

    /// Updates the held-modifier bit set.
    pub(crate) fn set_modifier(&self, modifier: Modifier, down: bool) {
        let bit = match modifier {
            Modifier::Ctrl => CTRL,
            Modifier::Shift => SHIFT,
            Modifier::Alt => ALT,
            Modifier::Meta => META,
        };
        let previous = self.modifiers.load(Ordering::Relaxed);
        let next = if down {
            previous | bit
        } else {
            previous & !bit
        };
        self.modifiers.store(next, Ordering::Relaxed);
    }

    /// A snapshot of the held modifiers.
    pub(crate) fn modifiers(&self) -> KeyModifiers {
        let bits = self.modifiers.load(Ordering::Relaxed);
        KeyModifiers {
            ctrl: bits & CTRL != 0,
            shift: bits & SHIFT != 0,
            alt: bits & ALT != 0,
            meta: bits & META != 0,
        }
    }

    /// Builds an event with the current timestamp and delivers it through the sink.
    pub(crate) fn emit(&self, build: impl FnOnce(f64) -> InputEvent) {
        if !self.is_running() {
            return;
        }
        let event = build(self.now());
        let mut guard = lock(&self.sink);
        if let Some(sink) = guard.as_mut() {
            sink(event);
        }
    }
}

impl Default for Shared {
    fn default() -> Self {
        Self::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    #[test]
    fn drops_events_when_inactive() {
        let shared = Shared::new();
        let seen = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&seen);
        shared.begin(
            Instant::now(),
            Box::new(move |_| {
                counter.fetch_add(1, Ordering::Relaxed);
            }),
        );
        shared.end();
        shared.emit(|t| InputEvent::Wheel {
            t,
            dx: 0.0,
            dy: 1.0,
        });
        assert_eq!(seen.load(Ordering::Relaxed), 0);
    }

    #[test]
    fn tracks_modifiers() {
        let shared = Shared::new();
        shared.set_modifier(Modifier::Ctrl, true);
        shared.set_modifier(Modifier::Shift, true);
        let snapshot = shared.modifiers();
        assert!(snapshot.ctrl && snapshot.shift);
        shared.set_modifier(Modifier::Ctrl, false);
        assert!(!shared.modifiers().ctrl);
    }

    #[test]
    fn stamps_events_on_the_session_clock() {
        let shared = Shared::new();
        let seen = Arc::new(std::sync::Mutex::new(Vec::new()));
        let sink_seen = Arc::clone(&seen);
        shared.begin(
            Instant::now(),
            Box::new(move |event| {
                if let Ok(mut events) = sink_seen.lock() {
                    events.push(event.time());
                }
            }),
        );
        shared.emit(|t| InputEvent::MoveRel {
            t,
            dx: 1.0,
            dy: 0.0,
        });
        shared.emit(|t| InputEvent::MoveRel {
            t,
            dx: 1.0,
            dy: 0.0,
        });
        shared.end();
        let times = seen.lock().map(|events| events.clone()).unwrap_or_default();
        assert_eq!(times.len(), 2);
        assert!(times[0] >= 0.0 && times[1] >= times[0]);
    }
}
