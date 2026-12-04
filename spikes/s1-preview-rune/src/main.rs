//! Runs the S1 preview spike. Pass `--media <file>` for a video, `--hud` for the
//! floating HUD, `--exit-after <s>` for a timed demo, or Rune's headless flags
//! (`--snap out.png`, `--tree tree.json`, `--script script.json --frames 60`).

#![forbid(unsafe_code)]

use anyhow::Result;
use spike_s1_preview_rune::{media, options, windows};

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let opts = options();
    if let Some(path) = &opts.media
        && std::env::args().any(|a| a == "--bench")
    {
        media::ensure_media(path)?;
        return media::bench(path);
    }

    let hud = opts.hud;
    rune::run_windows(move |displays| windows(displays, hud));
    Ok(())
}
