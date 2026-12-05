#![forbid(unsafe_code)]
// A binary crate: every module is internal, so `pub` marks crate-facing API only.
#![allow(unreachable_pub)]

//! `ezdit` desktop application entry point: a Rune shell over the ezdit engine.

mod app;
mod command_palette;
mod dialogs;
mod flows;
mod fonts;
mod icons;
mod inspector;
mod media;
mod preview;
mod projects;
mod recorder;
mod shell;
mod shortcuts;
mod theme;
mod timeline;
mod toasts;
mod ui;

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    tracing::info!(version = env!("CARGO_PKG_VERSION"), "ezdit starting");
    app::run();
}
