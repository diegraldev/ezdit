//! Wire protocol. Kept deliberately small so the browser client and this crate
//! can be audited side by side. Every message is one JSON object on a WebSocket
//! text frame; `type` discriminates envelopes, `kind` discriminates events.

use serde::{Deserialize, Serialize};

pub const PROTOCOL_VERSION: u8 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MouseButton {
    Left,
    Right,
    Middle,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Modifiers {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub meta: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DisplayInfo {
    /// Desktop-space origin in the companion's coordinate units.
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    /// Physical pixels per coordinate unit (2.0 on a Retina display).
    pub scale: f64,
}

/// A single input sample. `t` is a high-resolution monotonic timestamp in
/// seconds since the companion started. Absolute coordinates are in the
/// companion's desktop coordinate space; `Rel` carries pointer deltas instead
/// (Wayland has no absolute cursor position).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum WireEvent {
    Move {
        t: f64,
        x: f64,
        y: f64,
    },
    Rel {
        t: f64,
        dx: f64,
        dy: f64,
    },
    Down {
        t: f64,
        button: MouseButton,
        #[serde(skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
    },
    Up {
        t: f64,
        button: MouseButton,
        #[serde(skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
    },
    Wheel {
        t: f64,
        dx: f64,
        dy: f64,
        #[serde(skip_serializing_if = "Option::is_none")]
        x: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        y: Option<f64>,
    },
    Key {
        t: f64,
        key: String,
        code: String,
        modifiers: Modifiers,
        down: bool,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientMessage {
    /// Must be the first message. The token is auto-detected through `GET
    /// /pair` (or shown in the tray/panel for manual entry).
    Pair {
        token: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        client: Option<String>,
    },
    /// Clock sync probe. The server echoes `id` and `t` and adds its own time.
    Ping { id: u64, t: f64 },
    /// Toggle the recording session. Key events are only emitted while active.
    Session { active: bool },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerMessage {
    Hello {
        version: u8,
        platform: String,
        absolute: bool,
        relative: bool,
        displays: Vec<DisplayInfo>,
        pairing_required: bool,
        session: bool,
    },
    Paired {
        ok: bool,
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<String>,
    },
    Pong {
        id: u64,
        /// Server monotonic time at the moment the ping was handled.
        t: f64,
        /// Client timestamp echoed back verbatim.
        echo: f64,
    },
    Session {
        active: bool,
    },
    Event {
        event: WireEvent,
    },
    Error {
        message: String,
    },
}

impl ClientMessage {
    pub fn parse(text: &str) -> Result<Self, serde_json::Error> {
        serde_json::from_str(text)
    }
}

impl ServerMessage {
    pub fn encode(&self) -> String {
        // Envelopes are plain owned data; serialization cannot fail.
        serde_json::to_string(self)
            .unwrap_or_else(|_| r#"{"type":"error","message":"serialization failed"}"#.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_pair_message() {
        let msg = ClientMessage::parse(r#"{"type":"pair","token":"ABCD-2345","client":"pwa"}"#)
            .expect("pair parses");
        assert_eq!(
            msg,
            ClientMessage::Pair {
                token: "ABCD-2345".into(),
                client: Some("pwa".into())
            }
        );
    }

    #[test]
    fn parses_ping_and_session() {
        assert_eq!(
            ClientMessage::parse(r#"{"type":"ping","id":7,"t":123.5}"#).unwrap(),
            ClientMessage::Ping { id: 7, t: 123.5 }
        );
        assert_eq!(
            ClientMessage::parse(r#"{"type":"session","active":true}"#).unwrap(),
            ClientMessage::Session { active: true }
        );
    }

    #[test]
    fn rejects_unknown_envelope() {
        assert!(ClientMessage::parse(r#"{"type":"shutdown"}"#).is_err());
        assert!(ClientMessage::parse("not json").is_err());
    }

    #[test]
    fn encodes_event_envelope_exactly() {
        let msg = ServerMessage::Event {
            event: WireEvent::Down {
                t: 1.25,
                button: MouseButton::Left,
                x: Some(0.5),
                y: Some(0.25),
            },
        };
        assert_eq!(
            msg.encode(),
            r#"{"type":"event","event":{"kind":"down","t":1.25,"button":"left","x":0.5,"y":0.25}}"#
        );
    }

    #[test]
    fn omits_missing_absolute_coordinates() {
        let msg = ServerMessage::Event {
            event: WireEvent::Down {
                t: 2.0,
                button: MouseButton::Right,
                x: None,
                y: None,
            },
        };
        assert_eq!(
            msg.encode(),
            r#"{"type":"event","event":{"kind":"down","t":2.0,"button":"right"}}"#
        );
    }

    #[test]
    fn roundtrips_relative_and_key_events() {
        let rel = WireEvent::Rel {
            t: 0.001,
            dx: -3.0,
            dy: 4.0,
        };
        let json = serde_json::to_string(&rel).unwrap();
        assert_eq!(json, r#"{"kind":"rel","t":0.001,"dx":-3.0,"dy":4.0}"#);
        assert_eq!(serde_json::from_str::<WireEvent>(&json).unwrap(), rel);

        let key = WireEvent::Key {
            t: 9.5,
            key: "a".into(),
            code: "KeyA".into(),
            modifiers: Modifiers {
                ctrl: true,
                ..Modifiers::default()
            },
            down: true,
        };
        let json = serde_json::to_string(&key).unwrap();
        assert_eq!(
            json,
            r#"{"kind":"key","t":9.5,"key":"a","code":"KeyA","modifiers":{"ctrl":true,"shift":false,"alt":false,"meta":false},"down":true}"#
        );
        assert_eq!(serde_json::from_str::<WireEvent>(&json).unwrap(), key);
    }

    #[test]
    fn roundtrips_hello_and_pong() {
        let hello = ServerMessage::Hello {
            version: PROTOCOL_VERSION,
            platform: "linux-wayland".into(),
            absolute: false,
            relative: true,
            displays: Vec::new(),
            pairing_required: true,
            session: false,
        };
        let json = hello.encode();
        let parsed: ServerMessage = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed, hello);

        let pong = ServerMessage::Pong {
            id: 3,
            t: 12.5,
            echo: 11.9,
        };
        assert_eq!(
            pong.encode(),
            r#"{"type":"pong","id":3,"t":12.5,"echo":11.9}"#
        );
    }
}
