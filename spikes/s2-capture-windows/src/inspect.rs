//! `--inspect`: report the fragment structure of an MP4 produced on Windows.
//!
//! This is portable on purpose: the hardware validation run happens on Windows,
//! but the file can be checked on any machine (and the check is exercised by the
//! unit tests on Linux).

use std::path::Path;

use crate::mp4probe;
use crate::{Result, SpikeError};

/// Print the top-level box list and the fragmented-MP4 verdict for `path`.
pub fn inspect(path: &Path) -> Result<()> {
    let data = std::fs::read(path)
        .map_err(|error| SpikeError::io("read", path.display().to_string(), error))?;
    let scan = mp4probe::scan(&data);
    println!(
        "{}: {} bytes, boxes [{}], fragments {}, fragmented={}, truncated_tail={:?}",
        path.display(),
        data.len(),
        scan.sequence().join(" "),
        scan.fragment_count(),
        scan.is_fragmented(),
        scan.truncated_tail
    );
    if let Some(brand) = scan.major_brand(&data) {
        println!("major brand: {}", String::from_utf8_lossy(&brand));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_file_is_a_readable_error() {
        let error = inspect(Path::new("/nonexistent/spike-capture-windows.mp4")).unwrap_err();
        let message = error.to_string();
        assert!(message.starts_with("Cannot read `"), "{message}");
        assert!(message.contains("spike-capture-windows.mp4"));
    }
}
