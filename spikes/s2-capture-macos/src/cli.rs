//! Command-line parsing, hand-rolled: a spike should not grow a clap tree.

use std::path::PathBuf;

use thiserror::Error;

/// Default capture length, matching the card's 30 s validation run.
pub const DEFAULT_DURATION_SECONDS: f64 = 30.0;
/// Default frame rate.
pub const DEFAULT_FPS: u32 = 60;
/// Default output file.
pub const DEFAULT_OUTPUT: &str = "s2-capture-macos.mp4";

/// A parsed command.
#[derive(Debug, Clone, PartialEq)]
pub enum Command {
    /// Capture the screen for a while and write a fragmented MP4.
    Capture(CaptureOptions),
    /// Inspect an existing MP4 and report whether it is fragmented.
    Validate {
        /// File to inspect.
        path: PathBuf,
    },
    /// Print usage.
    Help,
}

/// Options for a capture run.
#[derive(Debug, Clone, PartialEq)]
pub struct CaptureOptions {
    /// Seconds to record.
    pub duration: f64,
    /// Frames per second.
    pub fps: u32,
    /// Output path.
    pub out: PathBuf,
    /// Display id to capture; the first display when omitted.
    pub display: Option<u32>,
    /// Capture the microphone as a second audio track.
    pub mic: bool,
    /// List capturable displays/windows and exit.
    pub list: bool,
}

impl Default for CaptureOptions {
    fn default() -> Self {
        Self {
            duration: DEFAULT_DURATION_SECONDS,
            fps: DEFAULT_FPS,
            out: PathBuf::from(DEFAULT_OUTPUT),
            display: None,
            mic: true,
            list: false,
        }
    }
}

/// Why the arguments could not be parsed.
#[derive(Debug, Error, PartialEq)]
pub enum CliError {
    /// An unknown flag or subcommand was passed.
    #[error("unknown argument `{argument}`; run with --help to see the supported flags")]
    UnknownArgument {
        /// The offending token.
        argument: String,
    },
    /// A flag that takes a value was last on the command line.
    #[error("`{flag}` needs a value, for example `{flag} 60`")]
    MissingValue {
        /// The flag missing its value.
        flag: String,
    },
    /// A numeric flag had a non-numeric value.
    #[error("`{flag}` expects a number but got `{value}`")]
    InvalidNumber {
        /// The flag.
        flag: String,
        /// The value as written.
        value: String,
    },
    /// Duration was zero, negative or not finite.
    #[error("`--duration` must be a positive number of seconds, got `{value}`")]
    InvalidDuration {
        /// The value as written.
        value: String,
    },
    /// `validate` was called without a path.
    #[error("`validate` needs an MP4 path, for example `validate out.mp4`")]
    MissingValidatePath,
}

/// Parse command-line arguments (without the program name).
pub fn parse<I>(args: I) -> Result<Command, CliError>
where
    I: IntoIterator<Item = String>,
{
    let mut args = args.into_iter().peekable();
    let Some(first) = args.peek() else {
        return Ok(Command::Capture(CaptureOptions::default()));
    };

    if first == "validate" {
        let _ = args.next();
        let Some(path) = args.next() else {
            return Err(CliError::MissingValidatePath);
        };
        return Ok(Command::Validate {
            path: PathBuf::from(path),
        });
    }

    let mut options = CaptureOptions::default();
    while let Some(argument) = args.next() {
        match argument.as_str() {
            "-h" | "--help" | "help" => return Ok(Command::Help),
            "--list" => options.list = true,
            "--no-mic" => options.mic = false,
            "--duration" => {
                let value = args.next().ok_or(CliError::MissingValue {
                    flag: "--duration".to_owned(),
                })?;
                let seconds: f64 = value.parse().map_err(|_| CliError::InvalidNumber {
                    flag: "--duration".to_owned(),
                    value: value.clone(),
                })?;
                if !seconds.is_finite() || seconds <= 0.0 {
                    return Err(CliError::InvalidDuration { value });
                }
                options.duration = seconds;
            }
            "--fps" => {
                let value = args.next().ok_or(CliError::MissingValue {
                    flag: "--fps".to_owned(),
                })?;
                options.fps = value.parse().map_err(|_| CliError::InvalidNumber {
                    flag: "--fps".to_owned(),
                    value,
                })?;
            }
            "--out" => {
                options.out = PathBuf::from(args.next().ok_or(CliError::MissingValue {
                    flag: "--out".to_owned(),
                })?);
            }
            "--display" => {
                let value = args.next().ok_or(CliError::MissingValue {
                    flag: "--display".to_owned(),
                })?;
                options.display = Some(value.parse().map_err(|_| CliError::InvalidNumber {
                    flag: "--display".to_owned(),
                    value,
                })?);
            }
            other => {
                return Err(CliError::UnknownArgument {
                    argument: other.to_owned(),
                });
            }
        }
    }

    Ok(Command::Capture(options))
}

/// Usage text for `--help`.
pub fn usage() -> String {
    format!(
        "\
S2-M spike: ScreenCaptureKit screen + system audio + mic -> fragmented MP4

Usage:
  spike-s2-capture-macos [options]        capture (macOS only)
  spike-s2-capture-macos validate <mp4>   check that an MP4 is fragmented
  spike-s2-capture-macos --list           list displays and windows (macOS only)

Options:
  --duration <seconds>  capture length (default {DEFAULT_DURATION_SECONDS})
  --fps <rate>          frames per second (default {DEFAULT_FPS})
  --out <path>          output file (default {DEFAULT_OUTPUT})
  --display <id>        display id to capture (default: first display)
  --no-mic              do not capture the microphone
  -h, --help            show this help

Hardware validation needs Screen Recording permission (macOS 13+) and, for
--no-mic off, Microphone permission. See README.md for the exact recipe.
"
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse_strs(args: &[&str]) -> Result<Command, CliError> {
        parse(args.iter().map(|s| (*s).to_owned()))
    }

    #[test]
    fn defaults_match_the_card() {
        let Command::Capture(options) = parse_strs(&[]).expect("empty args") else {
            panic!("expected capture");
        };

        assert_eq!(options.duration, 30.0);
        assert_eq!(options.fps, 60);
        assert_eq!(options.out, PathBuf::from("s2-capture-macos.mp4"));
        assert!(options.mic);
        assert!(!options.list);
        assert_eq!(options.display, None);
    }

    #[test]
    fn parses_all_flags() {
        let Command::Capture(options) = parse_strs(&[
            "--duration",
            "45",
            "--fps",
            "30",
            "--out",
            "/tmp/run.mp4",
            "--display",
            "2",
            "--no-mic",
            "--list",
        ])
        .expect("valid flags") else {
            panic!("expected capture");
        };

        assert_eq!(options.duration, 45.0);
        assert_eq!(options.fps, 30);
        assert_eq!(options.out, PathBuf::from("/tmp/run.mp4"));
        assert_eq!(options.display, Some(2));
        assert!(!options.mic);
        assert!(options.list);
    }

    #[test]
    fn validate_subcommand_takes_a_path() {
        assert_eq!(
            parse_strs(&["validate", "out.mp4"]).expect("valid"),
            Command::Validate {
                path: PathBuf::from("out.mp4")
            }
        );
    }

    #[test]
    fn validate_without_path_is_an_error() {
        assert_eq!(
            parse_strs(&["validate"]),
            Err(CliError::MissingValidatePath)
        );
    }

    #[test]
    fn help_is_recognised() {
        assert_eq!(parse_strs(&["--help"]).expect("help"), Command::Help);
        assert!(usage().contains("validate"));
    }

    #[test]
    fn unknown_argument_is_rejected() {
        assert_eq!(
            parse_strs(&["--bogus"]),
            Err(CliError::UnknownArgument {
                argument: "--bogus".to_owned()
            })
        );
    }

    #[test]
    fn missing_and_invalid_values_are_rejected() {
        assert_eq!(
            parse_strs(&["--fps"]),
            Err(CliError::MissingValue {
                flag: "--fps".to_owned()
            })
        );
        assert_eq!(
            parse_strs(&["--fps", "sixty"]),
            Err(CliError::InvalidNumber {
                flag: "--fps".to_owned(),
                value: "sixty".to_owned()
            })
        );
        assert_eq!(
            parse_strs(&["--duration", "0"]),
            Err(CliError::InvalidDuration {
                value: "0".to_owned()
            })
        );
        assert_eq!(
            parse_strs(&["--duration", "-5"]),
            Err(CliError::InvalidDuration {
                value: "-5".to_owned()
            })
        );
    }
}
