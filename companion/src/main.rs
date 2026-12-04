//! ezdit companion: an opt-in, loopback-only bridge that streams desktop input
//! telemetry to the ezdit PWA so auto-zoom can follow clicks anywhere.
//!
//! Linux opens a compact status panel and keeps running in the tray. Windows
//! and macOS live entirely in the tray with a native menu. `--headless` keeps
//! the original terminal-only behaviour for CI and servers.

#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

mod assets;
mod backend;
mod cli;
mod hub;
#[cfg(target_os = "linux")]
mod install;
mod keys;
mod origin;
mod platform;
mod protocol;
mod server;
mod token;

#[cfg(target_os = "linux")]
mod gui;
#[cfg(any(target_os = "windows", target_os = "macos"))]
mod instance;
#[cfg(target_os = "linux")]
mod single_instance;
#[cfg(any(target_os = "windows", target_os = "macos"))]
mod tray;

use std::io;
use std::net::TcpListener;
use std::process::ExitCode;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;

use cli::{Action, Options, PORT_ATTEMPTS};
use hub::Hub;

fn main() -> ExitCode {
    #[cfg(target_os = "windows")]
    attach_parent_console();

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

    match options.action {
        Action::Install => return run_install(),
        Action::Uninstall => return run_uninstall(),
        Action::Run => {}
    }

    if options.headless {
        return run_headless(options);
    }

    #[cfg(target_os = "linux")]
    {
        run_gui(options)
    }
    #[cfg(any(target_os = "windows", target_os = "macos"))]
    {
        run_tray_mode(options)
    }
    #[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
    {
        let _ = options;
        eprintln!(
            "This platform has no tray integration. Use --headless on a supported input backend."
        );
        ExitCode::FAILURE
    }
}

fn run_headless(options: Options) -> ExitCode {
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

#[cfg(target_os = "linux")]
fn run_gui(options: Options) -> ExitCode {
    let (controller, wake_rx) = gui::controller();

    let _instance_guard = match single_instance::claim() {
        Ok(Some((guard, listener))) => {
            single_instance::spawn_listener(listener, controller.clone());
            Some(guard)
        }
        Ok(None) => {
            println!("ezdit companion is already running; showing its panel.");
            return ExitCode::SUCCESS;
        }
        Err(error) => {
            eprintln!("warning: single-instance guard unavailable: {error}");
            None
        }
    };

    {
        let running = controller.running_flag();
        if ctrlc::set_handler(move || {
            running.store(false, Ordering::Relaxed);
        })
        .is_err()
        {
            eprintln!("warning: Ctrl-C handler could not be installed");
        }
    }

    let token = options.token.clone().unwrap_or_else(token::load_or_create);
    let platform = backend::platform_name().to_string();

    let listener = match bind_loopback(options.port) {
        Ok(listener) => listener,
        Err(error) => {
            let hub = Hub::new(token.clone(), platform, options.verbose);
            let launch = gui::Launch {
                token,
                port: None,
                hub,
                startup_error: Some(format!(
                    "Cannot listen on 127.0.0.1:{}..: {error}",
                    options.port
                )),
                backend_error: None,
                controller,
            };
            return finish_gui(launch, wake_rx, None);
        }
    };
    let port = match listener.local_addr() {
        Ok(address) => address.port(),
        Err(error) => {
            eprintln!("fatal: cannot read listener address: {error}");
            return ExitCode::FAILURE;
        }
    };

    let hub = Hub::new(token.clone(), platform, options.verbose);
    let backend = backend::spawn(hub.clone());
    let backend_error = match backend {
        Ok(backend) => {
            hub.set_capabilities(backend.absolute(), backend.relative());
            None
        }
        Err(error) => Some(error),
    };

    println!(
        "ezdit companion {}: ws://127.0.0.1:{port} — pairing token {token}",
        env!("CARGO_PKG_VERSION")
    );
    if let Some(error) = &backend_error {
        eprintln!("warning: no input backend: {error}");
        print_permission_help();
    }

    let server_running = controller.running_flag();
    let server_hub = hub.clone();
    let origins = options.origins;
    let server = thread::spawn(move || {
        server::serve(server_hub, listener, origins, server_running);
    });

    let launch = gui::Launch {
        token,
        port: Some(port),
        hub,
        startup_error: None,
        backend_error,
        controller,
    };

    finish_gui(launch, wake_rx, Some(server))
}

#[cfg(target_os = "linux")]
fn finish_gui(
    launch: gui::Launch,
    wake_rx: std::sync::mpsc::Receiver<gui::Wake>,
    server: Option<thread::JoinHandle<()>>,
) -> ExitCode {
    let controller = launch.controller.clone();
    let hub = launch.hub.clone();

    let result = gui::run(launch, wake_rx);

    controller.stop();
    if let Some(server) = server {
        let _ = server.join();
    }

    println!(
        "\nStopped. {} input event(s) streamed.",
        hub.event_count.load(Ordering::Relaxed)
    );

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fatal: cannot open the companion panel: {error}");
            eprintln!("Run with --headless to use the terminal-only mode.");
            ExitCode::FAILURE
        }
    }
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn run_tray_mode(options: Options) -> ExitCode {
    let _instance_guard = match instance::acquire() {
        Ok(Some(lock)) => Some(lock),
        Ok(None) => {
            println!("ezdit companion is already running in the tray.");
            return ExitCode::SUCCESS;
        }
        Err(error) => {
            eprintln!("warning: single-instance lock unavailable: {error}");
            None
        }
    };

    let token = options.token.clone().unwrap_or_else(token::load_or_create);
    let platform = backend::platform_name().to_string();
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

    let listener = match bind_loopback(options.port) {
        Ok(listener) => listener,
        Err(error) => {
            let hub = Hub::new(token.clone(), platform, options.verbose);
            let config = tray::Config {
                token,
                port: None,
                hub,
                startup_error: Some(format!(
                    "Cannot listen on 127.0.0.1:{}..: {error}",
                    options.port
                )),
                backend_error: None,
                running,
            };
            return finish_tray(config, None);
        }
    };
    let port = match listener.local_addr() {
        Ok(address) => address.port(),
        Err(error) => {
            eprintln!("fatal: cannot read listener address: {error}");
            return ExitCode::FAILURE;
        }
    };

    let hub = Hub::new(token.clone(), platform, options.verbose);
    let backend = backend::spawn(hub.clone());
    let backend_error = match backend {
        Ok(backend) => {
            hub.set_capabilities(backend.absolute(), backend.relative());
            None
        }
        Err(error) => Some(error),
    };

    println!(
        "ezdit companion {}: ws://127.0.0.1:{port} — pairing token {token}",
        env!("CARGO_PKG_VERSION")
    );
    if let Some(error) = &backend_error {
        eprintln!("warning: no input backend: {error}");
        print_permission_help();
    }

    let server_running = running.clone();
    let server_hub = hub.clone();
    let origins = options.origins;
    let server = thread::spawn(move || {
        server::serve(server_hub, listener, origins, server_running);
    });

    let config = tray::Config {
        token,
        port: Some(port),
        hub,
        startup_error: None,
        backend_error,
        running,
    };

    finish_tray(config, Some(server))
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
fn finish_tray(config: tray::Config, server: Option<thread::JoinHandle<()>>) -> ExitCode {
    let running = config.running.clone();
    let hub = config.hub.clone();

    let result = tray::run(config);

    running.store(false, Ordering::SeqCst);
    if let Some(server) = server {
        let _ = server.join();
    }

    println!(
        "\nStopped. {} input event(s) streamed.",
        hub.event_count.load(Ordering::Relaxed)
    );

    match result {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("fatal: {error}");
            eprintln!("Run with --headless to use the terminal-only mode.");
            ExitCode::FAILURE
        }
    }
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

fn run_install() -> ExitCode {
    #[cfg(target_os = "linux")]
    {
        match install::install_current_exe() {
            Ok(paths) => {
                println!("ezdit companion installed.");
                println!("  Binary:   {}", paths.bin.display());
                println!("  Icon:     {}", paths.icon.display());
                println!("  Launcher: {}", paths.desktop.display());
                println!();
                println!("Open it from your app menu. It stays in the tray while it runs.");
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("install failed: {error}");
                ExitCode::FAILURE
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        eprintln!(
            "App-menu installation is only implemented on Linux. \
             Download the .app (macOS) or use the PowerShell shortcut note (Windows)."
        );
        ExitCode::FAILURE
    }
}

fn run_uninstall() -> ExitCode {
    #[cfg(target_os = "linux")]
    {
        let paths = match install::InstallPaths::from_env() {
            Ok(paths) => paths,
            Err(error) => {
                eprintln!("uninstall failed: {error}");
                return ExitCode::FAILURE;
            }
        };
        match install::uninstall(&paths) {
            Ok(report) if report.removed.is_empty() => {
                println!("ezdit companion is not installed in {}.", display_home());
                ExitCode::SUCCESS
            }
            Ok(report) => {
                println!(
                    "ezdit companion removed ({} file(s)).",
                    report.removed.len()
                );
                println!("The pairing token was kept.");
                ExitCode::SUCCESS
            }
            Err(error) => {
                eprintln!("uninstall failed: {error}");
                ExitCode::FAILURE
            }
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        eprintln!("App-menu uninstallation is only implemented on Linux.");
        ExitCode::FAILURE
    }
}

#[cfg(target_os = "linux")]
fn display_home() -> String {
    std::env::var("HOME").unwrap_or_else(|_| "the home directory".into())
}

#[cfg(target_os = "windows")]
fn attach_parent_console() {
    use windows_sys::Win32::System::Console::{AttachConsole, ATTACH_PARENT_PROCESS};
    // SAFETY: AttachConsole only changes this process's console attachment.
    // It fails harmlessly when there is no parent console (Explorer launch).
    unsafe {
        AttachConsole(ATTACH_PARENT_PROCESS);
    }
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
    eprintln!("{}", backend::permission_hint());
}

fn print_help() {
    println!(
        "ezdit-companion {}\n\
         \n\
         Usage: ezdit-companion [options]\n\
         \n\
         Without --headless, the companion lives in the system tray. Linux also\n\
         opens a compact status panel because Wayland trays cannot host popovers;\n\
         Windows and macOS use the native tray menu only. Quit stops the bridge.\n\
         \n\
         Options:\n\
           --headless        Terminal-only mode (CI, servers, remote shells)\n\
           --install         Install the app-menu entry and icon (Linux)\n\
           --uninstall       Remove the app-menu entry and icon (Linux)\n\
           --port <PORT>     Preferred port (default {}; retries the next {})\n\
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
        env!("CARGO_PKG_VERSION"),
        cli::DEFAULT_PORT,
        PORT_ATTEMPTS
    );
}
