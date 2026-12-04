//! Command-line configuration and defaults.

use std::path::PathBuf;

use thiserror::Error;

/// Default capture length, chosen to match the S2 acceptance run.
pub const DEFAULT_SECONDS: f64 = 30.0;
/// Default output file (a fragmented MP4).
pub const DEFAULT_OUTPUT: &str = "capture-windows.mp4";
/// Default capture rate.
pub const DEFAULT_FPS: u32 = 60;

/// What the process should do after reading its arguments.
#[derive(Debug, Clone, PartialEq)]
pub enum Invocation {
    /// Record with this configuration.
    Run(Config),
    /// Print usage and exit successfully.
    Help,
}

/// Validated settings for one capture run.
#[derive(Debug, Clone, PartialEq)]
pub struct Config {
    /// Length of the recording in seconds.
    pub seconds: f64,
    /// Destination fragmented MP4.
    pub output: PathBuf,
    /// Requested frame rate (WGC delivers on display refresh; this paces the encoder).
    pub fps: u32,
    /// Zero-based index into the monitor list.
    pub display: usize,
    /// Capture the default render device's loopback plus the default microphone.
    pub audio: bool,
    /// Show the capture-excluded HUD window.
    pub hud: bool,
    /// Preferred encoder name; other candidates are tried in order when it fails.
    pub encoder: Option<String>,
    /// Only scan this existing file for fragmented-MP4 structure.
    pub inspect: Option<PathBuf>,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            seconds: DEFAULT_SECONDS,
            output: PathBuf::from(DEFAULT_OUTPUT),
            fps: DEFAULT_FPS,
            display: 0,
            audio: true,
            hud: true,
            encoder: None,
            inspect: None,
        }
    }
}

impl Config {
    /// Read arguments (without the program name) into an [`Invocation`].
    pub fn parse_args<I>(args: I) -> Result<Invocation, ConfigError>
    where
        I: IntoIterator<Item = String>,
    {
        let mut config = Self::default();
        let mut args = args.into_iter();
        while let Some(flag) = args.next() {
            match flag.as_str() {
                "-h" | "--help" => return Ok(Invocation::Help),
                "--seconds" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--seconds"))?;
                    let seconds: f64 = raw
                        .parse()
                        .map_err(|_| ConfigError::InvalidValue("--seconds", raw.clone()))?;
                    if !(1.0..=600.0).contains(&seconds) {
                        return Err(ConfigError::InvalidValue("--seconds", raw));
                    }
                    config.seconds = seconds;
                }
                "--out" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--out"))?;
                    if raw.trim().is_empty() {
                        return Err(ConfigError::InvalidValue("--out", raw));
                    }
                    config.output = PathBuf::from(raw);
                }
                "--fps" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--fps"))?;
                    let fps: u32 = raw
                        .parse()
                        .map_err(|_| ConfigError::InvalidValue("--fps", raw.clone()))?;
                    if !(1..=240).contains(&fps) {
                        return Err(ConfigError::InvalidValue("--fps", raw));
                    }
                    config.fps = fps;
                }
                "--display" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--display"))?;
                    let display: usize = raw
                        .parse()
                        .map_err(|_| ConfigError::InvalidValue("--display", raw.clone()))?;
                    if display > 15 {
                        return Err(ConfigError::InvalidValue("--display", raw));
                    }
                    config.display = display;
                }
                "--encoder" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--encoder"))?;
                    let trimmed = raw.trim();
                    if trimmed.is_empty() {
                        return Err(ConfigError::InvalidValue("--encoder", raw));
                    }
                    config.encoder = Some(trimmed.to_owned());
                }
                "--inspect" => {
                    let raw = args.next().ok_or(ConfigError::MissingValue("--inspect"))?;
                    if raw.trim().is_empty() {
                        return Err(ConfigError::InvalidValue("--inspect", raw));
                    }
                    config.inspect = Some(PathBuf::from(raw));
                }
                "--no-audio" => config.audio = false,
                "--no-hud" => config.hud = false,
                other => return Err(ConfigError::UnknownArgument(other.to_owned())),
            }
        }
        Ok(Invocation::Run(config))
    }

    /// Absolute or relative output path as a display string.
    pub fn output_display(&self) -> String {
        self.output.display().to_string()
    }
}

/// What usage text to print.
pub const USAGE: &str = "\
spike-capture-windows — T0.4/S2-W hardware validation

USAGE:
    cargo run -p spike-capture-windows --release --features ffmpeg -- [OPTIONS]

OPTIONS:
    --seconds <SECS>    Record length, 1..=600 (default 30)
    --out <PATH>        Output fragmented MP4 (default capture-windows.mp4)
    --fps <FPS>         Requested frame rate, 1..=240 (default 60)
    --display <INDEX>   Zero-based monitor index (default 0)
    --encoder <NAME>    Preferred FFmpeg encoder (h264_nvenc, h264_qsv, h264_amf, ...)
    --inspect <PATH>    Only scan an existing file and report its MP4 fragments
    --no-audio          Skip WASAPI loopback and microphone
    --no-hud            Do not show the capture-excluded HUD
    -h, --help          Print this help
";

/// Problems with the command line. Each message is one actionable sentence.
#[derive(Debug, Clone, PartialEq, Error)]
pub enum ConfigError {
    /// A flag that takes a value was last on the line.
    #[error("Option {0} needs a value, for example `{0} 30`.")]
    MissingValue(&'static str),
    /// The value was not accepted by that flag.
    #[error("Value `{1}` is not valid for {0}; run with --help to see the accepted range.")]
    InvalidValue(&'static str, String),
    /// The flag does not exist.
    #[error("Unknown option `{0}`; run with --help to see the available options.")]
    UnknownArgument(String),
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Invocation, ConfigError> {
        Config::parse_args(args.iter().map(|arg| (*arg).to_owned()))
    }

    fn run(args: &[&str]) -> Config {
        match parse(args).expect("valid arguments") {
            Invocation::Run(config) => config,
            Invocation::Help => panic!("expected a run, got help"),
        }
    }

    #[test]
    fn defaults_match_the_acceptance_run() {
        let config = run(&[]);
        assert_eq!(config.seconds, 30.0);
        assert_eq!(config.fps, 60);
        assert_eq!(config.display, 0);
        assert!(config.audio);
        assert!(config.hud);
        assert_eq!(config.output, PathBuf::from("capture-windows.mp4"));
        assert_eq!(config.encoder, None);
        assert_eq!(config.inspect, None);
    }

    #[test]
    fn every_flag_is_honoured() {
        let config = run(&[
            "--seconds",
            "12.5",
            "--out",
            "out/demo.mp4",
            "--fps",
            "120",
            "--display",
            "2",
            "--encoder",
            "h264_nvenc",
            "--no-audio",
            "--no-hud",
        ]);
        assert_eq!(config.seconds, 12.5);
        assert_eq!(config.output, PathBuf::from("out/demo.mp4"));
        assert_eq!(config.fps, 120);
        assert_eq!(config.display, 2);
        assert_eq!(config.encoder.as_deref(), Some("h264_nvenc"));
        assert!(!config.audio);
        assert!(!config.hud);
    }

    #[test]
    fn inspect_takes_a_path() {
        let config = run(&["--inspect", "capture.mp4"]);
        assert_eq!(config.inspect, Some(PathBuf::from("capture.mp4")));
        assert_eq!(
            parse(&["--inspect"]).unwrap_err(),
            ConfigError::MissingValue("--inspect")
        );
    }

    #[test]
    fn help_short_circuits() {
        assert_eq!(
            parse(&["--seconds", "5", "--help"]).unwrap(),
            Invocation::Help
        );
        assert_eq!(parse(&["-h"]).unwrap(), Invocation::Help);
    }

    #[test]
    fn bad_values_are_readable() {
        assert_eq!(
            parse(&["--seconds"]).unwrap_err(),
            ConfigError::MissingValue("--seconds")
        );
        assert_eq!(
            parse(&["--seconds", "0"]).unwrap_err(),
            ConfigError::InvalidValue("--seconds", "0".into())
        );
        assert_eq!(
            parse(&["--fps", "fast"]).unwrap_err(),
            ConfigError::InvalidValue("--fps", "fast".into())
        );
        assert_eq!(
            parse(&["--wat"]).unwrap_err(),
            ConfigError::UnknownArgument("--wat".into())
        );
        assert_eq!(
            parse(&["--out", "  "]).unwrap_err(),
            ConfigError::InvalidValue("--out", "  ".into())
        );
    }

    #[test]
    fn error_messages_are_single_sentences() {
        for error in [
            ConfigError::MissingValue("--out"),
            ConfigError::InvalidValue("--fps", "0".into()),
            ConfigError::UnknownArgument("--nope".into()),
        ] {
            let text = error.to_string();
            assert!(
                text.ends_with('.'),
                "message must read as a sentence: {text}"
            );
        }
    }
}
