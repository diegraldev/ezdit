//! ezdit companion: an opt-in, loopback-only bridge that streams desktop input
//! telemetry to the ezdit PWA so auto-zoom can follow clicks anywhere.
//!
//! It has no tray icon dependency: it runs in a terminal, prints the pairing
//! token, and exits with Ctrl-C. Nothing is ever written to a log file; the
//! pairing token is the only persisted data.

mod backend;
mod hub;
mod keys;
mod origin;
mod protocol;
mod server;
mod token;

use std::io;
use std::net::TcpListener;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use hub::Hub;

const DEFAULT_PORT: u16 = 47823;
const PORT_ATTEMPTS: u16 = 10;

struct Options {
    port: u16,
    token: Option<String>,
    origins: Vec<String>,
    verbose: bool,
    help: bool,
}

impl Options {
    fn parse(args: impl Iterator<Item = String>) -> Result<Self, String> {
        let mut options = Options {
            port: DEFAULT_PORT,
            token: None,
            origins: Vec::new(),
            verbose: false,
            help: false,
        };
        let mut args = args.peekable();
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--help" | "-h" => options.help = true,
                "--verbose" => options.verbose = true,
                "--port" => {
                    let value = args.next().ok_or("--port needs a value")?;
                    options.port = value
                        .parse()
                        .map_err(|_| format!("invalid port: {value}"))?;
                }
                "--token" => {
                    options.token = Some(args.next().ok_or("--token needs a value")?.to_string());
                }
                "--origin" => {
                    options
                        .origins
                        .push(args.next().ok_or("--origin needs a value")?.to_string());
                }
                other => return Err(format!("unknown argument: {other}")),
            }
        }
        Ok(options)
    }
}

fn main() -> ExitCode {
    let options = match Options::parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(message) => {
            eprintln!("{message}\n\nRun with --help for usage.");
            return ExitCode::from(2);
        }
    };
    if options.help {
        print_help();
        return ExitCode::SUCCESS;
    }

    let token = options.token.clone().unwrap_or_else(token::load_or_create);
    let listener = match bind_loopback(options.port) {
        Ok(listener) => listener,
        Err(error) => {
            eprintln!("fatal: cannot bind 127.0.0.1:{}..: {error}", options.port);
            return ExitCode::FAILURE;
        }
    };
    let port = match listener.local_addr() {
        Ok(address) => address.port(),
        Err(error) => {
            eprintln!("fatal: cannot read listener address: {error}");
            return ExitCode::FAILURE;
        }
    };

    let platform = backend::platform_name().to_string();
    let hub = Hub::new(token.clone(), platform, options.verbose);

    print_banner(port, &token);

    let backend = match backend::spawn(hub.clone()) {
        Ok(backend) => backend,
        Err(error) => {
            eprintln!("\nfatal: no input backend: {error}");
            print_permission_help();
            return ExitCode::FAILURE;
        }
    };
    hub.set_capabilities(backend.absolute(), backend.relative());
    println!("backend: {}", backend.label());
    if let Some(hint) = backend::desktop_hint() {
        println!("note: {hint}");
    }
    println!("\nWaiting for the editor. Ctrl-C to quit.\n");

    let running = Arc::new(AtomicBool::new(true));
    {
        let running = running.clone();
        if ctrlc::set_handler(move || {
            running.store(false, Ordering::Relaxed);
        })
        .is_err()
        {
            eprintln!("warning: Ctrl-C handler could not be installed");
        }
    }

    server::serve(hub.clone(), listener, options.origins, running);

    println!(
        "\nStopped. {} input event(s) streamed.",
        hub.event_count.load(Ordering::Relaxed)
    );
    ExitCode::SUCCESS
}

fn bind_loopback(port: u16) -> io::Result<TcpListener> {
    let mut last_error = None;
    for offset in 0..PORT_ATTEMPTS {
        let Some(candidate) = port.checked_add(offset) else {
            break;
        };
        match TcpListener::bind(("127.0.0.1", candidate)) {
            Ok(listener) => return Ok(listener),
            Err(error) if error.kind() == io::ErrorKind::AddrInUse => {
                last_error = Some(error);
            }
            Err(error) => return Err(error),
        }
    }
    Err(last_error
        .unwrap_or_else(|| io::Error::new(io::ErrorKind::AddrInUse, "no free port in range")))
}

fn print_banner(port: u16, token: &str) {
    println!();
    println!("  ezdit companion {}", env!("CARGO_PKG_VERSION"));
    println!("  ──────────────────────────────────────────────");
    println!("  WebSocket   ws://127.0.0.1:{port}");
    println!("  Pair token  {token}");
    println!("  ──────────────────────────────────────────────");
    println!("  Enter the URL and token once in ezdit → Recorder →");
    println!("  Desktop companion. This bridge only listens on loopback.");
}

fn print_permission_help() {
    #[cfg(target_os = "linux")]
    {
        eprintln!(
            "Linux: your user must be able to read /dev/input/event*.\n\
             Run `sudo usermod -aG input $USER`, then log out and back in.\n\
             On Wayland this is the only way to observe clicks in other apps."
        );
    }
    #[cfg(target_os = "macos")]
    {
        eprintln!(
            "macOS: grant Accessibility permission in System Settings →\n\
             Privacy & Security → Accessibility, then restart the companion."
        );
    }
    #[cfg(target_os = "windows")]
    {
        eprintln!("Windows: no extra permission is required.");
    }
}

fn print_help() {
    println!(
        "ezdit-companion {}\n\
         \n\
         Usage: ezdit-companion [options]\n\
         \n\
         Options:\n\
           --port <PORT>     Preferred port (default {DEFAULT_PORT}; retries the next {PORT_ATTEMPTS})\n\
           --token <TOKEN>   Override the persisted pairing token\n\
           --origin <URL>    Extra allowed Origin (repeatable)\n\
           --verbose         Print each streamed event to stdout\n\
           -h, --help        Show this help\n\
         \n\
         Environment:\n\
           EZDIT_COMPANION_BACKEND=rdev|evdev  Force an input backend (Linux)\n\
         \n\
         The server binds 127.0.0.1 only, requires the pairing token, and streams\n\
         events only while a recording session is active. No logs are written.",
        env!("CARGO_PKG_VERSION")
    );
}
