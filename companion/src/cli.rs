//! Command-line parsing, kept separate from `main` so it can be tested on a
//! machine with no display and without starting the server.

pub const DEFAULT_PORT: u16 = 47823;
pub const PORT_ATTEMPTS: u16 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    /// Open the status panel and run the bridge.
    Run,
    /// Copy the binary, icon and desktop entry into the user's home.
    Install,
    /// Remove the files created by `Action::Install`.
    Uninstall,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    pub port: u16,
    pub token: Option<String>,
    pub origins: Vec<String>,
    pub verbose: bool,
    /// Terminal-only mode used by CI and servers.
    pub headless: bool,
    pub action: Action,
    pub help: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            port: DEFAULT_PORT,
            token: None,
            origins: Vec::new(),
            verbose: false,
            headless: false,
            action: Action::Run,
            help: false,
        }
    }
}

impl Options {
    pub fn parse(args: impl Iterator<Item = String>) -> Result<Self, String> {
        let mut options = Options::default();
        let mut args = args;
        while let Some(arg) = args.next() {
            match arg.as_str() {
                "--help" | "-h" => options.help = true,
                "--headless" => options.headless = true,
                "--install" => set_action(&mut options, Action::Install)?,
                "--uninstall" => set_action(&mut options, Action::Uninstall)?,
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

fn set_action(options: &mut Options, action: Action) -> Result<(), String> {
    if options.action != Action::Run && options.action != action {
        return Err("choose only one of --install and --uninstall".into());
    }
    options.action = action;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Options, String> {
        Options::parse(args.iter().map(|arg| (*arg).to_string()))
    }

    #[test]
    fn defaults_to_the_gui_on_the_default_port() {
        let options = parse(&[]).expect("empty arguments parse");
        assert_eq!(options.action, Action::Run);
        assert!(!options.headless);
        assert!(!options.verbose);
        assert_eq!(options.port, DEFAULT_PORT);
        assert_eq!(options.token, None);
        assert!(options.origins.is_empty());
    }

    #[test]
    fn headless_keeps_the_old_terminal_mode() {
        let options = parse(&[
            "--headless",
            "--port",
            "47900",
            "--token",
            "ABCD-2345",
            "--origin",
            "https://staging.example",
            "--origin",
            "http://localhost:5173",
            "--verbose",
        ])
        .expect("headless options parse");
        assert!(options.headless);
        assert!(options.verbose);
        assert_eq!(options.port, 47900);
        assert_eq!(options.token.as_deref(), Some("ABCD-2345"));
        assert_eq!(
            options.origins,
            vec![
                "https://staging.example".to_string(),
                "http://localhost:5173".to_string()
            ]
        );
    }

    #[test]
    fn install_and_uninstall_are_actions() {
        assert_eq!(
            parse(&["--install"]).expect("install parses").action,
            Action::Install
        );
        assert_eq!(
            parse(&["--uninstall"]).expect("uninstall parses").action,
            Action::Uninstall
        );
        assert!(parse(&["--install", "--uninstall"]).is_err());
        assert!(parse(&["--install", "--install"]).is_ok());
    }

    #[test]
    fn help_is_available_without_other_options() {
        let options = parse(&["--help"]).expect("help parses");
        assert!(options.help);
        assert_eq!(options.action, Action::Run);
    }

    #[test]
    fn rejects_unknown_or_incomplete_options() {
        assert!(parse(&["--nope"]).is_err());
        assert!(parse(&["--port"]).is_err());
        assert!(parse(&["--port", "not-a-port"]).is_err());
        assert!(parse(&["--token"]).is_err());
        assert!(parse(&["--origin"]).is_err());
    }
}
