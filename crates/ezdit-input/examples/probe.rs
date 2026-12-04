//! Manual check for the global input backend.
//!
//! ```bash
//! cargo run -p ezdit-input --example probe            # platform + permissions
//! cargo run -p ezdit-input --example probe -- 5       # also capture for 5 seconds
//! ```

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::Duration;

use ezdit_input::{InputSession, PermissionStatus, platform, probe_permissions};

fn main() {
    println!("platform: {}", platform::platform_name());
    for (kind, status) in probe_permissions() {
        println!("{kind:?}: {status:?}");
        if status != PermissionStatus::Granted {
            println!("  fix: {}", kind.fix());
        }
    }

    let seconds = std::env::args()
        .nth(1)
        .and_then(|value| value.parse::<f64>().ok())
        .filter(|value| value.is_finite() && *value > 0.0)
        .unwrap_or(0.0);
    if seconds == 0.0 {
        return;
    }

    let count = Arc::new(AtomicUsize::new(0));
    let counter = Arc::clone(&count);
    let mut session = InputSession::new();
    let started = session.start(Box::new(move |event| {
        if counter.fetch_add(1, Ordering::Relaxed) < 10 {
            println!("{event:?}");
        }
    }));
    if let Err(error) = started {
        println!("input unavailable: {error}");
        return;
    }

    std::thread::sleep(Duration::from_secs_f64(seconds.min(60.0)));
    session.stop();
    println!("captured {} events", count.load(Ordering::Relaxed));
}
