#![forbid(unsafe_code)]
//! `ScreenFast` desktop application entry point: a Rune shell over the ezdit engine.

fn main() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    tracing::info!(version = env!("CARGO_PKG_VERSION"), "ScreenFast starting");
    ezdit_app::app::run();
}
