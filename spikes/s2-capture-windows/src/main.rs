//! Entry point for the S2-W capture spike.

use std::process::ExitCode;

use spike_capture_windows::config::{Config, Invocation, USAGE};

fn main() -> ExitCode {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .with_target(false)
        .init();

    let invocation = match Config::parse_args(std::env::args().skip(1)) {
        Ok(invocation) => invocation,
        Err(error) => {
            eprintln!("{error}");
            return ExitCode::from(2);
        }
    };

    let config = match invocation {
        Invocation::Help => {
            println!("{USAGE}");
            return ExitCode::SUCCESS;
        }
        Invocation::Run(config) => config,
    };

    if let Some(path) = config.inspect.as_deref() {
        return match spike_capture_windows::inspect::inspect(path) {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("spike-capture-windows: {error}");
                ExitCode::FAILURE
            }
        };
    }

    match run(&config) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("spike-capture-windows: {error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(all(windows, feature = "ffmpeg"))]
fn run(config: &Config) -> spike_capture_windows::Result<()> {
    spike_capture_windows::pipeline::record(config)
}

#[cfg(all(windows, not(feature = "ffmpeg")))]
fn run(_config: &Config) -> spike_capture_windows::Result<()> {
    eprintln!(
        "This spike records only when built with the encoder: \
         cargo run -p spike-capture-windows --release --features ffmpeg -- --seconds 30"
    );
    Ok(())
}

#[cfg(not(windows))]
fn run(_config: &Config) -> spike_capture_windows::Result<()> {
    println!(
        "Windows Graphics Capture, WASAPI loopback and the excluded HUD are Windows-only. \
         On this host run `cargo test` for the portable A/V-drift, config and MP4 checks, \
         then validate on a Windows 11 machine with:"
    );
    println!("    cargo run -p spike-capture-windows --release --features ffmpeg -- --seconds 30");
    Ok(())
}
