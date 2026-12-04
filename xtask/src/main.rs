#![forbid(unsafe_code)]

//! Repository automation entry point.
//!
//! Run with `cargo xtask <task>`. Tasks are added by the cards that need them:
//!
//! - `golden` regenerates `fixtures/golden/` from the TS implementation (T0.3).
//! - `package` builds the platform installer (T5.1).
//! - `bundle-ffmpeg` stages the LGPL FFmpeg dynamic libraries (T5.1).

use std::process::ExitCode;

use anyhow::{Result, bail};

const USAGE: &str = "\
usage: cargo xtask <task>

tasks:
  golden          regenerate fixtures/golden/ from the TS implementation
  package         build the platform installer
  bundle-ffmpeg   stage the LGPL FFmpeg dynamic libraries
";

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("xtask: {error:#}");
            ExitCode::FAILURE
        }
    }
}

fn run() -> Result<()> {
    let task = std::env::args().nth(1);

    match task.as_deref() {
        Some(name @ ("golden" | "package" | "bundle-ffmpeg")) => {
            bail!("xtask task `{name}` is not implemented yet")
        }
        Some("-h" | "--help" | "help") | None => {
            print!("{USAGE}");
            Ok(())
        }
        Some(other) => {
            eprint!("{USAGE}");
            bail!("unknown xtask task `{other}`")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::USAGE;

    #[test]
    fn usage_lists_every_task() {
        for task in ["golden", "package", "bundle-ffmpeg"] {
            assert!(USAGE.contains(task), "usage is missing the `{task}` task");
        }
    }
}
