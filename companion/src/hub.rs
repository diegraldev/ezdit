//! Shared state between the WebSocket server and the input backends.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::time::{Duration, Instant};

use crate::protocol::{DisplayInfo, Modifiers, ServerMessage, WireEvent, PROTOCOL_VERSION};

/// How long a successful `GET /pair` keeps the editor marked as present.
///
/// The PWA probes auto-pair every 20 seconds while it is open, so a 60-second
/// lease survives one missed probe (focus change, a slow tab) and still turns
/// back to Listening within a minute after the editor closes. Without this, a
/// paired socket that the editor closes after its status probe would make the
/// panel flash between Connected and Listening while the editor says Connected.
const EDITOR_PRESENCE: Duration = Duration::from_secs(60);

/// What the panel and the tray report. `Connected` means a paired editor socket
/// is open or the editor answered auto-pair within the presence lease.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ConnectionState {
    Listening,
    Connected,
}

struct ClientSlot {
    id: u64,
    tx: mpsc::SyncSender<Arc<str>>,
}

pub struct Hub {
    clients: Mutex<Vec<ClientSlot>>,
    editor_seen_at: Mutex<Option<f64>>,
    next_id: AtomicU64,
    session: AtomicBool,
    started: Instant,
    pub token: String,
    pub platform: String,
    absolute: AtomicBool,
    relative: AtomicBool,
    pub displays: Vec<DisplayInfo>,
    pub verbose: bool,
    pub event_count: AtomicU64,
}

impl Hub {
    pub fn new(token: String, platform: String, verbose: bool) -> Arc<Self> {
        Arc::new(Self {
            clients: Mutex::new(Vec::new()),
            editor_seen_at: Mutex::new(None),
            next_id: AtomicU64::new(1),
            session: AtomicBool::new(false),
            started: Instant::now(),
            token,
            platform,
            absolute: AtomicBool::new(false),
            relative: AtomicBool::new(true),
            displays: Vec::new(),
            verbose,
            event_count: AtomicU64::new(0),
        })
    }

    pub fn set_capabilities(&self, absolute: bool, relative: bool) {
        self.absolute.store(absolute, Ordering::Relaxed);
        self.relative.store(relative, Ordering::Relaxed);
    }

    /// Monotonic high-resolution timestamp in seconds. This is the clock the
    /// whole protocol is expressed in; the PWA estimates the offset with pings.
    pub fn now(&self) -> f64 {
        self.started.elapsed().as_secs_f64()
    }

    pub fn session_active(&self) -> bool {
        self.session.load(Ordering::Relaxed)
    }

    /// Number of paired editor sessions. The panel polls this to turn the
    /// status pill from Listening to Connected without any extra plumbing.
    pub fn connected_clients(&self) -> usize {
        self.clients
            .lock()
            .map(|clients| clients.len())
            .unwrap_or(0)
    }

    /// Record that the editor answered the auto-pair endpoint. This is the
    /// long-lived half of the connection state: the PWA closes its probe socket
    /// after pairing, so the socket alone would report Listening while the
    /// editor still says Connected. Repeated probes refresh the lease.
    pub fn note_editor_presence(&self) {
        self.note_editor_presence_at(self.now());
    }

    fn note_editor_presence_at(&self, at: f64) {
        if let Ok(mut seen) = self.editor_seen_at.lock() {
            *seen = Some(at);
        }
    }

    /// Current connection state, polled by the panel and the tray.
    pub fn connection(&self) -> ConnectionState {
        self.connection_at(self.now())
    }

    fn connection_at(&self, now: f64) -> ConnectionState {
        if self.connected_clients() > 0 {
            return ConnectionState::Connected;
        }
        let present = self
            .editor_seen_at
            .lock()
            .ok()
            .and_then(|seen| *seen)
            .is_some_and(|seen| now - seen <= EDITOR_PRESENCE.as_secs_f64());
        if present {
            ConnectionState::Connected
        } else {
            ConnectionState::Listening
        }
    }

    pub fn set_session(&self, active: bool) {
        self.session.store(active, Ordering::Relaxed);
        println!(
            "{} recording session",
            if active { "▶ started" } else { "■ stopped" }
        );
    }

    pub fn hello(&self) -> ServerMessage {
        ServerMessage::Hello {
            version: PROTOCOL_VERSION,
            platform: self.platform.clone(),
            absolute: self.absolute.load(Ordering::Relaxed),
            relative: self.relative.load(Ordering::Relaxed),
            displays: self.displays.clone(),
            pairing_required: true,
            session: self.session_active(),
        }
    }

    pub fn add_client(&self, tx: mpsc::SyncSender<Arc<str>>) -> u64 {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        if let Ok(mut clients) = self.clients.lock() {
            clients.push(ClientSlot { id, tx });
            println!("✓ client paired ({} connected)", clients.len());
        }
        id
    }

    pub fn remove_client(&self, id: u64) {
        if let Ok(mut clients) = self.clients.lock() {
            clients.retain(|client| client.id != id);
            if clients.is_empty() && self.session_active() {
                self.set_session(false);
            }
            println!("· client disconnected ({} connected)", clients.len());
        }
    }

    /// Broadcast to every paired client. If a client's queue is full its oldest
    /// sample is dropped; the socket itself is never blocked by a slow tab.
    pub fn broadcast(&self, text: Arc<str>) {
        if let Ok(mut clients) = self.clients.lock() {
            clients.retain(|client| match client.tx.try_send(text.clone()) {
                Ok(()) | Err(mpsc::TrySendError::Full(_)) => true,
                Err(mpsc::TrySendError::Disconnected(_)) => false,
            });
        }
    }

    /// Publish one input event. Nothing leaves the process outside an active
    /// recording session, so a paired-but-idle editor cannot observe the desktop.
    /// Keyboard events are covered by the same gate.
    pub fn publish(&self, event: WireEvent) {
        if !self.session_active() {
            return;
        }
        self.event_count.fetch_add(1, Ordering::Relaxed);
        if self.verbose {
            println!("event {event:?}");
        }
        let envelope = ServerMessage::Event { event };
        self.broadcast(Arc::from(envelope.encode()));
    }
}

/// Modifier state shared by every keyboard device. A shortcut overlay wants
/// the union of whatever is held, not per-device state.
#[derive(Debug, Default)]
pub struct ModifierState {
    current: Mutex<Modifiers>,
}

impl ModifierState {
    pub fn snapshot(&self) -> Modifiers {
        self.current.lock().map(|m| *m).unwrap_or_default()
    }

    pub fn set(&self, modifier: crate::keys::Modifier, down: bool) {
        if let Ok(mut mods) = self.current.lock() {
            match modifier {
                crate::keys::Modifier::Ctrl => mods.ctrl = down,
                crate::keys::Modifier::Shift => mods.shift = down,
                crate::keys::Modifier::Alt => mods.alt = down,
                crate::keys::Modifier::Meta => mods.meta = down,
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::MouseButton;

    #[test]
    fn events_only_leave_the_process_during_a_session() {
        let hub = Hub::new("TEST-2345".into(), "test".into(), false);
        let (tx, rx) = mpsc::sync_channel(8);
        hub.add_client(tx);

        hub.publish(WireEvent::Down {
            t: 1.0,
            button: MouseButton::Left,
            x: None,
            y: None,
        });
        assert!(rx.try_recv().is_err(), "idle companion must stay silent");

        hub.set_session(true);
        hub.publish(WireEvent::Down {
            t: 1.1,
            button: MouseButton::Left,
            x: None,
            y: None,
        });
        let message = rx.try_recv().expect("session event is streamed");
        assert!(message.contains(r#""type":"event""#));
        assert!(message.contains(r#""kind":"down""#));
        hub.set_session(false);
    }

    #[test]
    fn hello_advertises_capabilities() {
        let hub = Hub::new("TEST-2345".into(), "linux-wayland".into(), false);
        hub.set_capabilities(false, true);
        let ServerMessage::Hello {
            relative, absolute, ..
        } = hub.hello()
        else {
            panic!("expected hello");
        };
        assert!(relative);
        assert!(!absolute);
    }

    #[test]
    fn tracks_paired_clients_for_the_status_panel() {
        let hub = Hub::new("TEST-2345".into(), "test".into(), false);
        assert_eq!(hub.connected_clients(), 0);
        let (tx, _rx) = mpsc::sync_channel(8);
        let first = hub.add_client(tx.clone());
        let second = hub.add_client(tx);
        assert_eq!(hub.connected_clients(), 2);
        hub.remove_client(first);
        assert_eq!(hub.connected_clients(), 1);
        hub.remove_client(second);
        assert_eq!(hub.connected_clients(), 0);
    }

    #[test]
    fn connection_state_follows_pair_and_disconnect() {
        let hub = Hub::new("TEST-2345".into(), "test".into(), false);
        assert_eq!(hub.connection(), ConnectionState::Listening);

        let (tx, _rx) = mpsc::sync_channel(8);
        let client = hub.add_client(tx);
        assert_eq!(hub.connection(), ConnectionState::Connected);

        hub.remove_client(client);
        assert_eq!(hub.connection(), ConnectionState::Listening);
    }

    #[test]
    fn editor_presence_keeps_connected_between_probe_sockets() {
        let hub = Hub::new("TEST-2345".into(), "test".into(), false);
        let lease = EDITOR_PRESENCE.as_secs_f64();

        hub.note_editor_presence_at(1.0);
        assert_eq!(hub.connection_at(1.0), ConnectionState::Connected);
        assert_eq!(hub.connection_at(1.0 + lease), ConnectionState::Connected);

        // A second probe refreshes the lease instead of letting it lapse.
        hub.note_editor_presence_at(1.0 + lease);
        assert_eq!(
            hub.connection_at(1.0 + lease * 1.5),
            ConnectionState::Connected
        );

        // No editor for one full lease: back to Listening.
        assert_eq!(
            hub.connection_at(1.0 + lease * 2.0 + 1.0),
            ConnectionState::Listening
        );
    }

    #[test]
    fn a_paired_socket_stays_connected_without_the_editor_lease() {
        let hub = Hub::new("TEST-2345".into(), "test".into(), false);
        let (tx, _rx) = mpsc::sync_channel(8);
        let client = hub.add_client(tx);
        assert_eq!(
            hub.connection_at(EDITOR_PRESENCE.as_secs_f64() * 10.0),
            ConnectionState::Connected
        );
        hub.remove_client(client);
        assert_eq!(
            hub.connection_at(EDITOR_PRESENCE.as_secs_f64() * 10.0),
            ConnectionState::Listening
        );
    }
}
