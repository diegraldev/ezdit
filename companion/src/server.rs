//! Minimal synchronous WebSocket server: one thread per connection, no async
//! runtime. The accept loop is non-blocking so Ctrl-C can stop it promptly.

use std::io;
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;
use tungstenite::{accept_hdr, Message, WebSocket};

use crate::hub::Hub;
use crate::protocol::{ClientMessage, ServerMessage};
use crate::token::tokens_match;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const AUTH_TIMEOUT: Duration = Duration::from_secs(60);
const POLL_INTERVAL: Duration = Duration::from_millis(20);

pub fn serve(hub: Arc<Hub>, listener: TcpListener, origins: Vec<String>, running: Arc<AtomicBool>) {
    if let Err(error) = listener.set_nonblocking(true) {
        eprintln!("fatal: cannot make listener non-blocking: {error}");
        return;
    }
    while running.load(Ordering::Relaxed) {
        match listener.accept() {
            Ok((stream, _)) => {
                let _ = stream.set_nodelay(true);
                let hub = hub.clone();
                let origins = origins.clone();
                thread::spawn(move || {
                    if let Err(error) = handle_connection(stream, hub, origins) {
                        // Connection errors are normal (tab closed, laptop slept).
                        if !is_disconnect(&error) {
                            eprintln!("connection error: {error}");
                        }
                    }
                });
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(Duration::from_millis(50));
            }
            Err(error) => {
                eprintln!("accept failed: {error}");
                thread::sleep(Duration::from_millis(200));
            }
        }
    }
}

fn is_disconnect(error: &tungstenite::Error) -> bool {
    matches!(
        error,
        tungstenite::Error::ConnectionClosed
            | tungstenite::Error::AlreadyClosed
            | tungstenite::Error::Protocol(_)
            | tungstenite::Error::Io(_)
    )
}

fn handle_connection(
    stream: TcpStream,
    hub: Arc<Hub>,
    origins: Vec<String>,
) -> Result<(), tungstenite::Error> {
    stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT))?;
    let allowed = origins.clone();
    let mut socket = match accept_hdr(stream, move |request: &Request, response: Response| {
        let origin = request
            .headers()
            .get("origin")
            .and_then(|value| value.to_str().ok());
        if !crate::origin::origin_allowed(origin, &allowed) {
            eprintln!("✗ rejected WebSocket from origin {origin:?}");
            let mut rejection = ErrorResponse::new(None);
            *rejection.status_mut() = StatusCode::FORBIDDEN;
            return Err(rejection);
        }
        Ok(response)
    }) {
        Ok(socket) => socket,
        Err(error) => {
            eprintln!("handshake failed: {error:?}");
            return Ok(());
        }
    };

    socket.get_mut().set_read_timeout(Some(POLL_INTERVAL))?;
    send_json(&mut socket, &hub.hello())?;

    // Pairing: only a client that knows the token may subscribe.
    let mut paired = false;
    let auth_deadline = Instant::now() + AUTH_TIMEOUT;
    while !paired {
        if Instant::now() > auth_deadline {
            send_json(
                &mut socket,
                &ServerMessage::Paired {
                    ok: false,
                    error: Some("pairing timed out".into()),
                },
            )?;
            return Ok(());
        }
        match read_message(&mut socket)? {
            Some(Message::Text(text)) => match ClientMessage::parse(text.as_str()) {
                Ok(ClientMessage::Pair { token, .. }) => {
                    if tokens_match(&hub.token, &token) {
                        paired = true;
                    } else {
                        send_json(
                            &mut socket,
                            &ServerMessage::Paired {
                                ok: false,
                                error: Some("invalid pairing token".into()),
                            },
                        )?;
                        return Ok(());
                    }
                }
                Ok(ClientMessage::Ping { id, t }) => {
                    send_json(
                        &mut socket,
                        &ServerMessage::Pong {
                            id,
                            t: hub.now(),
                            echo: t,
                        },
                    )?;
                }
                Ok(ClientMessage::Session { .. }) => {
                    send_json(
                        &mut socket,
                        &ServerMessage::Error {
                            message: "pair before starting a session".into(),
                        },
                    )?;
                }
                Err(_) => {
                    send_json(
                        &mut socket,
                        &ServerMessage::Error {
                            message: "unknown message".into(),
                        },
                    )?;
                }
            },
            Some(Message::Ping(payload)) => socket.send(Message::Pong(payload))?,
            Some(Message::Close(_)) | None => return Ok(()),
            Some(_) => {}
        }
    }

    send_json(
        &mut socket,
        &ServerMessage::Paired {
            ok: true,
            error: None,
        },
    )?;

    let (tx, rx) = mpsc::sync_channel::<Arc<str>>(4096);
    let client_id = hub.add_client(tx.clone());

    let result = client_loop(&mut socket, &hub, &rx);
    hub.remove_client(client_id);
    result
}

fn client_loop(
    socket: &mut WebSocket<TcpStream>,
    hub: &Hub,
    rx: &mpsc::Receiver<Arc<str>>,
) -> Result<(), tungstenite::Error> {
    let mut session_active = false;
    loop {
        // Flush queued broadcasts first; a slow client drops the oldest samples
        // rather than growing without bound.
        let mut wrote = false;
        while let Ok(text) = rx.try_recv() {
            socket.send(Message::text(text.to_string()))?;
            wrote = true;
        }
        if wrote {
            socket.flush()?;
        }

        match read_message(socket) {
            Ok(Some(Message::Text(text))) => match ClientMessage::parse(text.as_str()) {
                Ok(ClientMessage::Ping { id, t }) => {
                    send_json(
                        socket,
                        &ServerMessage::Pong {
                            id,
                            t: hub.now(),
                            echo: t,
                        },
                    )?;
                }
                Ok(ClientMessage::Session { active }) => {
                    session_active = active;
                    hub.set_session(active);
                    send_json(socket, &ServerMessage::Session { active })?;
                }
                Ok(ClientMessage::Pair { .. }) => {
                    send_json(
                        socket,
                        &ServerMessage::Error {
                            message: "already paired".into(),
                        },
                    )?;
                }
                Err(_) => {
                    send_json(
                        socket,
                        &ServerMessage::Error {
                            message: "unknown message".into(),
                        },
                    )?;
                }
            },
            Ok(Some(Message::Ping(payload))) => socket.send(Message::Pong(payload))?,
            Ok(Some(Message::Close(_))) | Ok(None) => {
                if session_active {
                    hub.set_session(false);
                }
                return Ok(());
            }
            Ok(Some(_)) => {}
            Err(tungstenite::Error::Io(error))
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) => {}
            Err(error) => return Err(error),
        }
    }
}

fn read_message(socket: &mut WebSocket<TcpStream>) -> Result<Option<Message>, tungstenite::Error> {
    match socket.read() {
        Ok(message) => Ok(Some(message)),
        Err(tungstenite::Error::ConnectionClosed) => Ok(None),
        Err(error) => Err(error),
    }
}

fn send_json(
    socket: &mut WebSocket<TcpStream>,
    message: &ServerMessage,
) -> Result<(), tungstenite::Error> {
    socket.send(Message::text(message.encode()))?;
    socket.flush()
}
