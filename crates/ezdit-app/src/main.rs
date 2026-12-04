#![forbid(unsafe_code)]

//! `ezdit` desktop application entry point.
//!
//! Scaffold only: the Rune shell lands in T3.1. The pinned `rune` dependency
//! lives here from day one so the exact git rev resolves and builds on every
//! CI target before any UI code depends on it.

// Keep the framework in the build graph even before the first element tree.
use rune as _;

use anyhow::Result;
use tracing_subscriber::EnvFilter;

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
        )
        .init();

    tracing::info!(
        version = env!("CARGO_PKG_VERSION"),
        "ezdit starting (UI scaffold)"
    );

    Ok(())
}
