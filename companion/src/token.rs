//! Pairing token generation, persistence and comparison.
//!
//! The token is the only thing persisted to disk. Input events are never
//! written anywhere.

use std::fs;
#[cfg(unix)]
use std::io::Write;
use std::path::PathBuf;

/// Ambiguous characters (I, O, 0, 1) are omitted so the token is easy to read
/// off a terminal and type on a phone-sized keyboard.
const ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub fn generate_token() -> String {
    let mut out = String::with_capacity(9);
    for i in 0..8 {
        if i == 4 {
            out.push('-');
        }
        let index = rand::random_range(0..ALPHABET.len());
        out.push(ALPHABET[index] as char);
    }
    out
}

/// Uppercase and drop separators so "abcd 2345" matches "ABCD-2345".
pub fn normalize(token: &str) -> String {
    token
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .flat_map(char::to_uppercase)
        .collect()
}

/// Constant-time-ish comparison: length differences leak, contents do not.
pub fn tokens_match(expected: &str, provided: &str) -> bool {
    let a = normalize(expected);
    let b = normalize(provided);
    if a.len() != b.len() || a.is_empty() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.bytes().zip(b.bytes()) {
        diff |= x ^ y;
    }
    diff == 0
}

pub(crate) fn config_dir() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        std::env::var_os("APPDATA").map(|base| PathBuf::from(base).join("ezdit-companion"))
    }
    #[cfg(target_os = "macos")]
    {
        std::env::var_os("HOME").map(|home| {
            PathBuf::from(home)
                .join("Library")
                .join("Application Support")
                .join("ezdit-companion")
        })
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        if let Some(base) = std::env::var_os("XDG_CONFIG_HOME") {
            return Some(PathBuf::from(base).join("ezdit-companion"));
        }
        std::env::var_os("HOME")
            .map(|home| PathBuf::from(home).join(".config").join("ezdit-companion"))
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos", unix)))]
    {
        None
    }
}

fn token_path() -> Option<PathBuf> {
    config_dir().map(|dir| dir.join("token"))
}

/// Return the persisted token, creating one on first run. Persistence is best
/// effort: a read-only home directory still works for the lifetime of the
/// process.
pub fn load_or_create() -> String {
    if let Some(path) = token_path() {
        if let Ok(text) = fs::read_to_string(&path) {
            let token = normalize(&text);
            if token.len() >= 6 {
                return format_token(&token);
            }
        }
        let token = generate_token();
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            if let Ok(mut file) = fs::OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .mode(0o600)
                .open(&path)
            {
                let _ = file.write_all(token.as_bytes());
                let _ = file.write_all(b"\n");
            }
        }
        #[cfg(not(unix))]
        {
            let _ = fs::write(&path, format!("{token}\n"));
        }
        return token;
    }
    generate_token()
}

fn format_token(normalized: &str) -> String {
    let mut out = String::with_capacity(normalized.len() + 1);
    for (i, c) in normalized.chars().enumerate() {
        if i == 4 && normalized.len() > 4 {
            out.push('-');
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_eight_character_token_in_groups() {
        for _ in 0..100 {
            let token = generate_token();
            assert_eq!(token.len(), 9, "{token}");
            assert_eq!(token.as_bytes()[4], b'-');
            assert!(token
                .bytes()
                .enumerate()
                .all(|(i, b)| i == 4 || ALPHABET.contains(&b)));
        }
    }

    #[test]
    fn normalizes_and_compares() {
        assert_eq!(normalize(" abcd-2345 "), "ABCD2345");
        assert!(tokens_match("ABCD-2345", "abcd 2345"));
        assert!(tokens_match("ABCD2345", "ABCD-2345"));
        assert!(!tokens_match("ABCD-2345", "ABCD-2346"));
        assert!(!tokens_match("ABCD-2345", "ABCD-234"));
        assert!(!tokens_match("", ""));
    }
}
