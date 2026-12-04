//! S2-M spike: ScreenCaptureKit screen + system audio + microphone to a
//! fragmented MP4, with an A/V drift measurement.
//!
//! macOS-only capture lives in [`spike_s2_capture_macos::macos`]; the fragment
//! scanner, the sync accumulator, the plan heuristic and the CLI are pure and
//! unit-tested on every platform, so Linux CI stays green.

use std::error::Error;
use std::process::ExitCode;

use spike_s2_capture_macos::cli::Command;
use spike_s2_capture_macos::{cli, fragment, report};

fn main() -> ExitCode {
    match run() {
        Ok(code) => code,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<ExitCode, Box<dyn Error>> {
    match cli::parse(std::env::args().skip(1))? {
        Command::Help => {
            print!("{}", cli::usage());
            Ok(ExitCode::SUCCESS)
        }
        Command::Validate { path } => {
            let bytes = std::fs::read(&path)
                .map_err(|error| format!("could not read `{}`: {error}", path.display()))?;
            let report = fragment::scan(&bytes);
            print!("{}", report::fragment_report(&report));
            if report.survives_kill() {
                Ok(ExitCode::SUCCESS)
            } else {
                Err(format!(
                    "`{}` is not a fragmented MP4 that would survive a kill",
                    path.display()
                )
                .into())
            }
        }
        Command::Capture(options) => capture(options),
    }
}

#[cfg(target_os = "macos")]
fn capture(options: cli::CaptureOptions) -> Result<ExitCode, Box<dyn Error>> {
    let Some(outcome) = spike_s2_capture_macos::macos::run(&options)? else {
        return Ok(ExitCode::SUCCESS);
    };
    print!("{}", report::sync_report(&outcome.sync));
    print!("{}", report::fragment_report(&outcome.fragments));
    println!(
        "encoded: {} dropped sample(s), {} microphone buffer(s)",
        outcome.dropped, outcome.mic_buffers
    );
    println!("output: {}", options.out.display());
    if outcome
        .sync
        .within_budget(spike_s2_capture_macos::metrics::DRIFT_BUDGET_MS)
        && outcome.fragments.survives_kill()
    {
        Ok(ExitCode::SUCCESS)
    } else {
        Err("spike acceptance failed: see the sync and MP4 verdicts above".into())
    }
}

#[cfg(not(target_os = "macos"))]
fn capture(_options: cli::CaptureOptions) -> Result<ExitCode, Box<dyn Error>> {
    eprintln!(
        "this spike captures the screen through ScreenCaptureKit, which only exists on macOS.\n\
         `--help`, `validate <mp4>` and `cargo test` work on Linux, and the macOS capture code\n\
         is compile-checked with `cargo check --target aarch64-apple-darwin`.\n\
         Run the capture on a Mac: see spikes/s2-capture-macos/README.md."
    );
    Ok(ExitCode::from(2))
}
