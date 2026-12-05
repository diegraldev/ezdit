//! Read-only mapping of DMA-BUF screen frames.
//!
//! Wayland compositors (niri among them) export screen frames as DMA-BUFs: PipeWire hands over a
//! file descriptor instead of a CPU pointer. A linear buffer (`modifier == 0`) can be mapped and
//! copied; tiled buffers are skipped so the recorder never emits colourful garbage.
//!
//! Mapping a foreign file descriptor is FFI, so this is the one module in the crate that opts out
//! of the crate-level `deny(unsafe_code)`; every block carries a `// SAFETY:` note.

#![allow(unsafe_code)]

use std::io;
use std::ptr;

/// A live read-only mapping of one DMA-BUF plane.
pub(crate) struct DmaBufMap {
    ptr: *mut libc::c_void,
    len: usize,
}

impl DmaBufMap {
    /// Maps `len` bytes of the descriptor `fd` for reading.
    ///
    /// # Errors
    ///
    /// Returns the OS error when the descriptor is not mappable, which is the normal case for
    /// GPU-tiled formats.
    pub(crate) fn map(fd: i32, len: usize) -> io::Result<Self> {
        if fd < 0 || len == 0 {
            return Err(io::Error::from_raw_os_error(libc::EINVAL));
        }
        // SAFETY: `fd` is the live DMA-BUF descriptor owned by the PipeWire buffer for the
        // duration of the capture callback, `len` is the computed size of one linear frame, and
        // the mapping is read-only and private to this process.
        let ptr = unsafe {
            libc::mmap(
                ptr::null_mut(),
                len,
                libc::PROT_READ,
                libc::MAP_SHARED,
                fd,
                0,
            )
        };
        if ptr == libc::MAP_FAILED {
            return Err(io::Error::last_os_error());
        }
        Ok(Self { ptr, len })
    }

    /// Borrows the mapped bytes.
    pub(crate) fn as_slice(&self) -> &[u8] {
        // SAFETY: `ptr` came from a successful `mmap` of `len` bytes that is still live, and the
        // borrow cannot outlive `self` (the mapping is unmapped in `Drop`).
        unsafe { std::slice::from_raw_parts(self.ptr.cast::<u8>(), self.len) }
    }
}

impl Drop for DmaBufMap {
    fn drop(&mut self) {
        // SAFETY: unmapping exactly the region mapped in `map`, after the last read through
        // `as_slice`; `munmap` only frees the mapping and cannot affect the compositor's fd.
        unsafe {
            libc::munmap(self.ptr, self.len);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_invalid_descriptors_without_panicking() {
        assert!(DmaBufMap::map(-1, 16).is_err());
        assert!(DmaBufMap::map(0, 0).is_err());
    }
}
