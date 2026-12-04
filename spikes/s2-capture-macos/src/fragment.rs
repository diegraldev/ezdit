//! Minimal ISO-BMFF (MP4) reader used to prove that the capture writes a
//! *fragmented* MP4.
//!
//! The spike is killed with `SIGKILL` on purpose: a plain MP4 has its `moov`
//! index at the end, so a killed file is unplayable. A fragmented MP4 writes
//! `ftyp` + `moov` (with an `mvex` box) up front and then one `moof` + `mdat`
//! pair per fragment, so everything before the last incomplete fragment stays
//! playable. This module only inspects top-level boxes (plus `mvex` inside
//! `moov`); it never trusts a length and never panics on truncated input.

/// One top-level ISO-BMFF box.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BoxHeader {
    /// Four-character box type, e.g. `b"moof"`.
    pub kind: [u8; 4],
    /// Byte offset of the box header in the file.
    pub offset: usize,
    /// Total box size in bytes, including its header.
    pub size: usize,
    /// Size of the box header (`8` for 32-bit, `16` for 64-bit sizes).
    pub header_len: usize,
}

impl BoxHeader {
    /// Type as a lossy UTF-8 string, for reports.
    pub fn kind_str(&self) -> String {
        String::from_utf8_lossy(&self.kind).into_owned()
    }
}

/// What [`scan`] found in a file.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FragmentReport {
    /// Top-level boxes in file order (only complete ones).
    pub boxes: Vec<BoxHeader>,
    /// `ftyp` is present.
    pub has_ftyp: bool,
    /// `moov` is present.
    pub has_moov: bool,
    /// `mvex` is present inside `moov` (fragmented-MP4 marker).
    pub has_mvex: bool,
    /// `moov` precedes the first `moof`.
    pub moov_before_first_moof: bool,
    /// Offset of the first incomplete box, if the file was cut short.
    pub truncated_at: Option<usize>,
    /// Bytes covered by complete top-level boxes.
    pub complete_bytes: usize,
}

impl FragmentReport {
    /// Number of `moof` boxes (= movie fragments).
    pub fn fragment_count(&self) -> usize {
        self.boxes.iter().filter(|b| &b.kind == b"moof").count()
    }

    /// Number of `moof` boxes immediately followed by an `mdat`.
    pub fn paired_fragment_count(&self) -> usize {
        self.boxes
            .windows(2)
            .filter(|pair| &pair[0].kind == b"moof" && &pair[1].kind == b"mdat")
            .count()
    }

    /// True when the file is a fragmented MP4 (`moov`/`mvex` before fragments).
    pub fn is_fragmented(&self) -> bool {
        self.has_ftyp
            && self.has_moov
            && self.has_mvex
            && self.moov_before_first_moof
            && self.fragment_count() >= 1
    }

    /// True when at least one complete fragment precedes the truncation point,
    /// i.e. a killed recording is still playable up to `complete_bytes`.
    pub fn survives_kill(&self) -> bool {
        self.is_fragmented() && self.paired_fragment_count() >= 1
    }
}

/// Scan a whole file (or any byte buffer) for top-level boxes.
///
/// Truncated input is expected: when a box header or body is cut short,
/// scanning stops and the offset is reported in [`FragmentReport::truncated_at`]
/// instead of failing.
pub fn scan(bytes: &[u8]) -> FragmentReport {
    let mut report = FragmentReport::default();
    let mut offset = 0usize;

    while offset < bytes.len() {
        let Some((header, _body)) = header_at(bytes, offset) else {
            report.truncated_at = Some(offset);
            break;
        };
        let Some(end) = header.offset.checked_add(header.size) else {
            report.truncated_at = Some(offset);
            break;
        };
        if end > bytes.len() {
            report.truncated_at = Some(offset);
            break;
        }
        report.boxes.push(header);
        offset = end;
    }

    report.complete_bytes = offset;
    report.has_ftyp = report.boxes.iter().any(|b| &b.kind == b"ftyp");
    report.has_moov = report.boxes.iter().any(|b| &b.kind == b"moov");

    if let Some(moov) = report.boxes.iter().find(|b| &b.kind == b"moov") {
        let start = moov.offset + moov.header_len;
        let end = moov.offset + moov.size;
        if end <= bytes.len() {
            report.has_mvex = child_exists(&bytes[start..end], b"mvex");
        }
    }

    report.moov_before_first_moof = match report.boxes.iter().position(|b| &b.kind == b"moof") {
        Some(first_moof) => report
            .boxes
            .iter()
            .position(|b| &b.kind == b"moov")
            .is_some_and(|moov| moov < first_moof),
        None => report.has_moov,
    };

    report
}

/// Parse one box header at `offset` and return it with the body range.
fn header_at(bytes: &[u8], offset: usize) -> Option<(BoxHeader, std::ops::Range<usize>)> {
    let remaining = bytes.len().checked_sub(offset)?;
    if remaining < 8 {
        return None;
    }
    let size32 = u32::from_be_bytes(bytes.get(offset..offset + 4)?.try_into().ok()?);
    let kind: [u8; 4] = bytes.get(offset + 4..offset + 8)?.try_into().ok()?;

    let (header_len, size) = match size32 {
        0 => (8usize, remaining),
        1 => {
            if remaining < 16 {
                return None;
            }
            let size64 = u64::from_be_bytes(bytes.get(offset + 8..offset + 16)?.try_into().ok()?);
            (16usize, usize::try_from(size64).ok()?)
        }
        n => (8usize, n as usize),
    };

    if size < header_len {
        return None;
    }
    let body_start = offset.checked_add(header_len)?;
    let end = offset.checked_add(size)?;
    Some((
        BoxHeader {
            kind,
            offset,
            size,
            header_len,
        },
        body_start..end,
    ))
}

/// True when `payload` contains a complete child box of `kind`.
fn child_exists(payload: &[u8], kind: &[u8; 4]) -> bool {
    let mut offset = 0usize;
    while offset < payload.len() {
        let Some((header, _)) = header_at(payload, offset) else {
            return false;
        };
        if &header.kind == kind {
            return true;
        }
        offset = match offset.checked_add(header.size) {
            Some(next) if next > offset => next,
            _ => return false,
        };
    }
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    fn boxed(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let size = u32::try_from(8 + payload.len()).expect("small test box");
        let mut out = size.to_be_bytes().to_vec();
        out.extend_from_slice(kind);
        out.extend_from_slice(payload);
        out
    }

    fn fragmented_mp4(fragments: usize) -> Vec<u8> {
        let mut file = boxed(b"ftyp", b"isom\0\0\0\0isom");
        let mut moov = boxed(b"mvhd", &[0; 100]);
        moov.extend_from_slice(&boxed(b"mvex", &boxed(b"mehd", &[0; 8])));
        file.extend_from_slice(&boxed(b"moov", &moov));
        for _ in 0..fragments {
            file.extend_from_slice(&boxed(b"moof", &[]));
            file.extend_from_slice(&boxed(b"mdat", &[0; 32]));
        }
        file
    }

    #[test]
    fn recognises_fragmented_mp4() {
        let file = fragmented_mp4(3);
        let report = scan(&file);

        assert!(report.has_ftyp);
        assert!(report.has_moov);
        assert!(report.has_mvex);
        assert!(report.moov_before_first_moof);
        assert_eq!(report.fragment_count(), 3);
        assert_eq!(report.paired_fragment_count(), 3);
        assert_eq!(report.truncated_at, None);
        assert_eq!(report.complete_bytes, file.len());
        assert!(report.is_fragmented());
        assert!(report.survives_kill());
    }

    #[test]
    fn plain_mp4_without_mvex_is_not_fragmented() {
        let mut file = boxed(b"ftyp", b"isom\0\0\0\0isom");
        file.extend_from_slice(&boxed(b"moov", &boxed(b"mvhd", &[0; 100])));
        file.extend_from_slice(&boxed(b"mdat", &[0; 32]));

        let report = scan(&file);
        assert!(!report.has_mvex);
        assert!(!report.is_fragmented());
        assert!(!report.survives_kill());
    }

    #[test]
    fn moov_after_moof_is_not_playable_on_kill() {
        let mut file = boxed(b"ftyp", b"isom\0\0\0\0isom");
        file.extend_from_slice(&boxed(b"moof", &[]));
        file.extend_from_slice(&boxed(b"mdat", &[0; 8]));
        file.extend_from_slice(&boxed(b"moov", &boxed(b"mvex", &[])));

        let report = scan(&file);
        assert!(!report.moov_before_first_moof);
        assert!(!report.is_fragmented());
    }

    #[test]
    fn truncated_mdat_keeps_the_playable_prefix() {
        let mut file = fragmented_mp4(2);
        let full_len = file.len();
        file.truncate(full_len - 10); // cut inside the second mdat

        let report = scan(&file);
        assert_eq!(report.boxes.len(), 5);
        assert!(report.truncated_at.is_some());
        assert_eq!(report.paired_fragment_count(), 1);
        assert_eq!(report.complete_bytes, full_len - 40);
        assert!(report.survives_kill());
    }

    #[test]
    fn truncated_header_is_reported_not_panicked() {
        let mut file = fragmented_mp4(1);
        file.extend_from_slice(&[0, 0, 0]);

        let report = scan(&file);
        assert_eq!(report.truncated_at, Some(file.len() - 3));
        assert_eq!(report.fragment_count(), 1);
    }

    #[test]
    fn size_zero_extends_to_end_of_file() {
        let mut file = boxed(b"ftyp", b"isom\0\0\0\0isom");
        file.extend_from_slice(&[0, 0, 0, 0]);
        file.extend_from_slice(b"mdat");
        file.extend_from_slice(&[7; 16]);

        let report = scan(&file);
        assert_eq!(report.boxes.len(), 2);
        assert_eq!(report.boxes[1].size, 24);
        assert_eq!(report.truncated_at, None);
    }

    #[test]
    fn sixty_four_bit_size_is_understood() {
        let mut file = Vec::new();
        file.extend_from_slice(&1u32.to_be_bytes());
        file.extend_from_slice(b"mdat");
        file.extend_from_slice(&24u64.to_be_bytes());
        file.extend_from_slice(&[9; 8]);

        let report = scan(&file);
        assert_eq!(report.boxes.len(), 1);
        assert_eq!(report.boxes[0].header_len, 16);
        assert_eq!(report.boxes[0].size, 24);
    }

    #[test]
    fn oversized_64_bit_length_is_truncation_not_overflow() {
        let mut file = Vec::new();
        file.extend_from_slice(&1u32.to_be_bytes());
        file.extend_from_slice(b"mdat");
        file.extend_from_slice(&u64::MAX.to_be_bytes());
        file.extend_from_slice(&[0; 8]);

        let report = scan(&file);
        assert!(report.boxes.is_empty());
        assert_eq!(report.truncated_at, Some(0));
        assert_eq!(report.complete_bytes, 0);
    }

    #[test]
    fn empty_file_is_not_fragmented() {
        let report = scan(&[]);
        assert!(!report.is_fragmented());
        assert_eq!(report.complete_bytes, 0);
    }
}
