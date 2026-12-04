//! Minimal synchronous WebSocket server: one thread per connection, no async
//! runtime. The accept loop is non-blocking so Ctrl-C can stop it promptly.
//!
//! The same loopback port also answers `GET /pair` for the ezdit PWA. That is
//! how the editor auto-detects a running companion without the user copying a
//! token. The endpoint is guarded by the same Origin allowlist as the socket;
//! a random site cannot read it.

use std::io::{self, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc};
use std::thread;
use std::time::{Duration, Instant};

use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;
use tungstenite::{accept_hdr, Message, WebSocket};

use crate::hub::Hub;
use crate::protocol::PROTOCOL_VERSION;
use crate::protocol::{ClientMessage, ServerMessage};
use crate::token::tokens_match;

const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
const AUTH_TIMEOUT: Duration = Duration::from_secs(60);
const POLL_INTERVAL: Duration = Duration::from_millis(20);
const MAX_HTTP_HEAD: usize = 8192;
const PAIR_PATH: &str = "/pair";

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

struct HttpHead {
    method: String,
    path: String,
    origin: Option<String>,
}

/// Peek (without consuming) at the HTTP request head so a plain `GET /pair`
/// can be answered before tungstenite takes over the socket.
fn peek_http_head(stream: &TcpStream) -> io::Result<Vec<u8>> {
    let mut buffer = vec![0u8; MAX_HTTP_HEAD];
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match stream.peek(&mut buffer) {
            Ok(0) => return Ok(Vec::new()),
            Ok(read) => {
                if buffer[..read]
                    .windows(4)
                    .any(|window| window == b"\r\n\r\n")
                    || read >= MAX_HTTP_HEAD
                {
                    return Ok(buffer[..read].to_vec());
                }
            }
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock
                        | io::ErrorKind::TimedOut
                        | io::ErrorKind::Interrupted
                ) => {}
            Err(error) => return Err(error),
        }
        if Instant::now() >= deadline {
            return Ok(Vec::new());
        }
        thread::sleep(Duration::from_millis(5));
    }
}

fn parse_http_head(bytes: &[u8]) -> Option<HttpHead> {
    let text = std::str::from_utf8(bytes).ok()?;
    let head = text.split("\r\n\r\n").next()?;
    let mut lines = head.split("\r\n");
    let mut request = lines.next()?.split_whitespace();
    let method = request.next()?.to_string();
    let target = request.next()?;
    let path = target.split('?').next().unwrap_or(target).to_string();
    let origin = lines
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("origin"))
        .map(|(_, value)| value.trim().to_string());
    Some(HttpHead {
        method,
        path,
        origin,
    })
}

fn handle_pair_request(stream: &mut TcpStream, hub: &Hub, origins: &[String]) -> io::Result<bool> {
    let head = peek_http_head(stream)?;
    let Some(request) = parse_http_head(&head) else {
        return Ok(false);
    };
    if request.path != PAIR_PATH {
        return Ok(false);
    }

    let response = match request.method.as_str() {
        "GET" => match pair_response(
            request.origin.as_deref(),
            origins,
            &hub.token,
            &hub.platform,
        ) {
            Some(response) => {
                // The editor only asks for the token from an allowed origin, so
                // this doubles as its presence heartbeat. Keep it even after the
                // probe socket closes; the panel polls `Hub::connection`.
                hub.note_editor_presence();
                response
            }
            None => forbidden_response(),
        },
        "OPTIONS" => {
            pair_preflight(request.origin.as_deref(), origins).unwrap_or_else(forbidden_preflight)
        }
        _ => method_not_allowed(),
    };
    stream.write_all(response.as_bytes())?;
    stream.flush()?;
    Ok(true)
}

fn pair_response(
    origin: Option<&str>,
    origins: &[String],
    token: &str,
    platform: &str,
) -> Option<String> {
    if !crate::origin::origin_allowed(origin, origins) {
        return None;
    }
    let body = serde_json::json!({
        "token": token,
        "version": PROTOCOL_VERSION,
        "platform": platform,
    })
    .to_string();
    let cors = origin
        .map(|origin| format!("Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n"))
        .unwrap_or_default();
    Some(format!(
        "HTTP/1.1 200 OK\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Access-Control-Allow-Private-Network: true\r\n\
         {cors}\
         Connection: close\r\n\
         \r\n\
         {body}",
        body.len()
    ))
}

fn pair_preflight(origin: Option<&str>, origins: &[String]) -> Option<String> {
    if !crate::origin::origin_allowed(origin, origins) {
        return None;
    }
    let cors = origin
        .map(|origin| format!("Access-Control-Allow-Origin: {origin}\r\nVary: Origin\r\n"))
        .unwrap_or_default();
    Some(format!(
        "HTTP/1.1 204 No Content\r\n\
         Access-Control-Allow-Methods: GET, OPTIONS\r\n\
         Access-Control-Allow-Headers: *\r\n\
         Access-Control-Allow-Private-Network: true\r\n\
         Access-Control-Max-Age: 600\r\n\
         {cors}\
         Content-Length: 0\r\n\
         Connection: close\r\n\
         \r\n"
    ))
}

fn forbidden_response() -> String {
    "HTTP/1.1 403 Forbidden\r\n\
     Content-Type: text/plain\r\n\
     Content-Length: 9\r\n\
     Connection: close\r\n\
     \r\n\
     forbidden"
        .to_string()
}

fn forbidden_preflight() -> String {
    "HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_string()
}

fn method_not_allowed() -> String {
    "HTTP/1.1 405 Method Not Allowed\r\n\
     Allow: GET, OPTIONS\r\n\
     Content-Length: 0\r\n\
     Connection: close\r\n\
     \r\n"
        .to_string()
}

fn handle_connection(
    mut stream: TcpStream,
    hub: Arc<Hub>,
    origins: Vec<String>,
) -> Result<(), tungstenite::Error> {
    stream.set_read_timeout(Some(HANDSHAKE_TIMEOUT))?;
    if handle_pair_request(&mut stream, &hub, &origins)? {
        return Ok(());
    }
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
        match read_message(&mut socket) {
            Ok(Some(Message::Text(text))) => match ClientMessage::parse(text.as_str()) {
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
            Ok(Some(Message::Ping(payload))) => socket.send(Message::Pong(payload))?,
            Ok(Some(Message::Close(_))) | Ok(None) => return Ok(()),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_pair_request_and_origin() {
        let request = parse_http_head(
            b"GET /pair?port=47823 HTTP/1.1\r\nHost: 127.0.0.1:47823\r\nOrigin: https://ezdit.gotors.dev\r\n\r\n",
        )
        .expect("request parses");
        assert_eq!(request.method, "GET");
        assert_eq!(request.path, "/pair");
        assert_eq!(request.origin.as_deref(), Some("https://ezdit.gotors.dev"));
    }

    #[test]
    fn pair_response_is_scoped_to_allowed_origins() {
        let allowed = vec!["https://staging.example".to_string()];
        let response = pair_response(
            Some("https://ezdit.gotors.dev"),
            &allowed,
            "ABCD-2345",
            "linux-wayland",
        )
        .expect("production origin is allowed");
        assert!(response.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(response.contains("Access-Control-Allow-Origin: https://ezdit.gotors.dev"));
        assert!(response.contains("Cache-Control: no-store"));
        let body = response.split("\r\n\r\n").nth(1).expect("body");
        let json: serde_json::Value = serde_json::from_str(body).expect("json body");
        assert_eq!(json["token"], "ABCD-2345");
        assert_eq!(json["version"], PROTOCOL_VERSION);
        assert_eq!(json["platform"], "linux-wayland");

        assert!(
            pair_response(Some("https://evil.example"), &allowed, "ABCD-2345", "linux").is_none()
        );
        assert!(pair_response(Some("null"), &allowed, "ABCD-2345", "linux").is_none());
    }

    #[test]
    fn native_pair_request_stays_local_without_cors_headers() {
        let response =
            pair_response(None, &[], "ABCD-2345", "linux").expect("native clients are allowed");
        assert!(!response.contains("Access-Control-Allow-Origin"));
    }

    #[test]
    fn preflight_allows_private_network_requests() {
        let response = pair_preflight(Some("http://localhost:5173"), &[])
            .expect("localhost dev server is allowed");
        assert!(response.starts_with("HTTP/1.1 204 No Content"));
        assert!(response.contains("Access-Control-Allow-Private-Network: true"));
        assert!(response.contains("Access-Control-Allow-Origin: http://localhost:5173"));
        assert!(pair_preflight(Some("https://evil.example"), &[]).is_none());
    }

    #[test]
    fn other_paths_are_left_for_the_websocket_handshake() {
        let request = parse_http_head(
            b"GET / HTTP/1.1\r\nHost: 127.0.0.1:47823\r\nUpgrade: websocket\r\n\r\n",
        )
        .expect("request parses");
        assert_eq!(request.path, "/");
    }
}
