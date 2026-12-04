//! Minimal fragmented-MP4 inspector.
//!
//! The S2 acceptance check "the file survives a kill" means the writer must emit
//! `ftyp` + `moov` + repeated `moof`/`mdat` pairs, so that every fragment up to
//! the kill point is decodable. This module only walks the top-level box list
//! and reports what it found; it is pure Rust so it can run on Linux against a
//! file produced on Windows.

/// One ISO-BMFF box header at the top level.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct BoxHeader {
    /// Four-character box type.
    pub kind: [u8; 4],
    /// Byte offset of the box header inside the file.
    pub offset: u64,
    /// Total box size including the header.
    pub size: u64,
}

impl BoxHeader {
    /// Box type as text, e.g. `"moof"`.
    pub fn kind_str(&self) -> String {
        String::from_utf8_lossy(&self.kind).into_owned()
    }
}

/// Result of walking the top-level boxes of a byte slice.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Scan {
    /// Every complete box found.
    pub boxes: Vec<BoxHeader>,
    /// Offset of a box that claims more bytes than the slice holds, if any.
    pub truncated_tail: Option<u64>,
    /// Offset of a box whose type could not be read, if any.
    pub malformed_tail: Option<u64>,
}

impl Scan {
    /// Number of top-level boxes of a given type.
    pub fn count(&self, kind: &[u8; 4]) -> usize {
        self.boxes
            .iter()
            .filter(|header| &header.kind == kind)
            .count()
    }

    /// Box types in order, for a readable dump.
    pub fn sequence(&self) -> Vec<String> {
        self.boxes.iter().map(BoxHeader::kind_str).collect()
    }

    /// Whether this file is a fragmented MP4 with an initialisation segment.
    ///
    /// A usable fragmented file needs `ftyp`, one `moov` carrying the track
    /// setup, and at least one `moof`. A killed recording legitimately ends
    /// with a truncated `mdat`; that is reported by [`Scan::truncated_tail`]
    /// instead of making the file look unusable.
    pub fn is_fragmented(&self) -> bool {
        self.count(b"ftyp") >= 1 && self.count(b"moov") >= 1 && self.count(b"moof") >= 1
    }

    /// Number of complete fragments (`moof` boxes).
    pub fn fragment_count(&self) -> usize {
        self.count(b"moof")
    }

    /// Major brand from the first `ftyp` box, e.g. `isom`.
    pub fn major_brand(&self, data: &[u8]) -> Option<[u8; 4]> {
        let header = self.boxes.iter().find(|header| &header.kind == b"ftyp")?;
        let start = usize::try_from(header.offset).ok()?.checked_add(8)?;
        let brand = data.get(start..start + 4)?;
        Some([brand[0], brand[1], brand[2], brand[3]])
    }
}

/// Walk the top-level boxes of `data`, stopping at the first incomplete one.
pub fn scan(data: &[u8]) -> Scan {
    let mut result = Scan::default();
    let mut offset = 0_usize;
    while offset + 8 <= data.len() {
        let header = &data[offset..offset + 8];
        let size32 = u32::from_be_bytes([header[0], header[1], header[2], header[3]]);
        let kind = [header[4], header[5], header[6], header[7]];
        let (size, header_len) = match size32 {
            0 => ((data.len() - offset) as u64, 8_u64),
            1 => {
                if offset + 16 > data.len() {
                    result.malformed_tail = Some(offset as u64);
                    break;
                }
                let large = &data[offset + 8..offset + 16];
                let mut bytes = [0_u8; 8];
                bytes.copy_from_slice(large);
                (u64::from_be_bytes(bytes), 16_u64)
            }
            size => (u64::from(size), 8_u64),
        };
        if size < header_len {
            result.malformed_tail = Some(offset as u64);
            break;
        }
        let end = offset as u64 + size;
        if end > data.len() as u64 {
            result.truncated_tail = Some(offset as u64);
            break;
        }
        result.boxes.push(BoxHeader {
            kind,
            offset: offset as u64,
            size,
        });
        offset = usize::try_from(end).unwrap_or(data.len());
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Build one box with a four-character type and the given payload.
    fn bx(kind: &[u8; 4], payload: &[u8]) -> Vec<u8> {
        let mut out = Vec::with_capacity(8 + payload.len());
        out.extend_from_slice(&(8 + payload.len() as u32).to_be_bytes());
        out.extend_from_slice(kind);
        out.extend_from_slice(payload);
        out
    }

    fn fragmented_file(fragments: usize) -> Vec<u8> {
        let mut data = bx(b"ftyp", b"isom\x00\x00\x02\x00isomiso2avc1mp41");
        data.extend(bx(b"moov", b"...."));
        for index in 0..fragments {
            data.extend(bx(b"moof", &[index as u8; 4]));
            data.extend(bx(b"mdat", &[index as u8; 8]));
        }
        data
    }

    #[test]
    fn recognises_a_fragmented_file() {
        let data = fragmented_file(3);
        let scan = scan(&data);
        assert!(scan.is_fragmented());
        assert_eq!(scan.fragment_count(), 3);
        assert_eq!(
            scan.sequence(),
            [
                "ftyp", "moov", "moof", "mdat", "moof", "mdat", "moof", "mdat"
            ]
        );
        assert_eq!(scan.truncated_tail, None);
        assert_eq!(scan.major_brand(&data), Some(*b"isom"));
    }

    #[test]
    fn a_progressive_file_is_not_fragmented() {
        let mut data = bx(b"ftyp", b"isom\x00\x00\x02\x00");
        data.extend(bx(b"moov", b"...."));
        data.extend(bx(b"mdat", b"...."));
        let scan = scan(&data);
        assert!(!scan.is_fragmented());
        assert_eq!(scan.fragment_count(), 0);
    }

    #[test]
    fn a_killed_file_keeps_the_fragments_written_so_far() {
        let data = fragmented_file(4);
        // Kill the process half-way through the fourth `mdat`.
        let killed = &data[..data.len() - 2];
        let scan = scan(killed);
        assert_eq!(scan.fragment_count(), 4);
        assert!(scan.is_fragmented());
        // All four `moof` boxes are intact; only the last payload is short.
        assert_eq!(scan.count(b"mdat"), 3);
        assert_eq!(scan.truncated_tail, Some(killed.len() as u64 - 14));
    }

    #[test]
    fn truncated_tail_is_reported_with_its_offset() {
        let data = fragmented_file(1);
        let cut = &data[..8];
        let scan = scan(cut);
        assert!(scan.boxes.is_empty());
        assert_eq!(scan.truncated_tail, Some(0));
    }

    #[test]
    fn large_size_boxes_are_understood() {
        let payload = b"payload!";
        let mut data = Vec::new();
        data.extend_from_slice(&1_u32.to_be_bytes());
        data.extend_from_slice(b"mdat");
        data.extend_from_slice(&(16_u64 + payload.len() as u64).to_be_bytes());
        data.extend_from_slice(payload);
        let scan = scan(&data);
        assert_eq!(scan.boxes.len(), 1);
        assert_eq!(scan.boxes[0].size, 24);
        assert_eq!(scan.boxes[0].kind_str(), "mdat");
    }

    #[test]
    fn size_zero_means_to_end_of_file() {
        let mut data = bx(b"ftyp", b"isom");
        data.extend_from_slice(&0_u32.to_be_bytes());
        data.extend_from_slice(b"free");
        data.extend_from_slice(b"trailing bytes");
        let scan = scan(&data);
        assert_eq!(scan.boxes.len(), 2);
        assert_eq!(scan.boxes[1].size, data.len() as u64 - scan.boxes[1].offset);
    }

    #[test]
    fn malformed_size_is_reported() {
        let mut data = Vec::new();
        data.extend_from_slice(&4_u32.to_be_bytes());
        data.extend_from_slice(b"junk");
        let scan = scan(&data);
        assert!(scan.boxes.is_empty());
        assert_eq!(scan.malformed_tail, Some(0));
    }
}
