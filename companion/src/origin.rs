//! Browser Origin allowlist for the WebSocket handshake.
//!
//! The server binds loopback only, but any web page in the user's browser can
//! still open a socket to 127.0.0.1. Rejecting unknown Origins stops a random
//! site from even reaching the pairing prompt.

/// Origins allowed out of the box: the deployed PWA and local dev servers.
const BUILTIN_ORIGINS: &[&str] = &["https://ezdit.gotors.dev"];

pub fn origin_allowed(origin: Option<&str>, extra: &[String]) -> bool {
    let Some(origin) = origin else {
        // Browsers always send Origin on WebSocket handshakes. A missing header
        // means a native client, which still has to present the pairing token.
        return true;
    };
    let trimmed = origin.trim();
    if trimmed.eq_ignore_ascii_case("null") {
        return false;
    }
    if extra
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(trimmed))
    {
        return true;
    }
    if BUILTIN_ORIGINS
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(trimmed))
    {
        return true;
    }
    let Some((scheme, authority)) = trimmed.split_once("://") else {
        return false;
    };
    if !scheme.eq_ignore_ascii_case("http") {
        return false;
    }
    let host = host_of(authority);
    matches!(
        host.as_deref(),
        Some("localhost") | Some("127.0.0.1") | Some("::1")
    )
}

fn host_of(authority: &str) -> Option<String> {
    let authority = authority.rsplit('@').next()?;
    if let Some(rest) = authority.strip_prefix('[') {
        let (host, _) = rest.split_once(']')?;
        return Some(host.to_ascii_lowercase());
    }
    let host = authority.split(':').next()?;
    if host.is_empty() {
        return None;
    }
    Some(host.to_ascii_lowercase())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_production_and_local_dev() {
        assert!(origin_allowed(Some("https://ezdit.gotors.dev"), &[]));
        assert!(origin_allowed(Some("http://localhost:5173"), &[]));
        assert!(origin_allowed(Some("http://localhost"), &[]));
        assert!(origin_allowed(Some("http://127.0.0.1:4173"), &[]));
        assert!(origin_allowed(Some("http://[::1]:5173"), &[]));
    }

    #[test]
    fn rejects_other_sites_and_insecure_production() {
        assert!(!origin_allowed(Some("https://evil.example"), &[]));
        assert!(!origin_allowed(Some("http://ezdit.gotors.dev"), &[]));
        assert!(!origin_allowed(
            Some("https://ezdit.gotors.dev.evil.example"),
            &[]
        ));
        assert!(!origin_allowed(Some("null"), &[]));
        assert!(!origin_allowed(Some("file://"), &[]));
        assert!(!origin_allowed(Some("http://localhost.evil.example"), &[]));
        assert!(!origin_allowed(Some("http://not-localhost:5173"), &[]));
    }

    #[test]
    fn supports_extra_origins_and_native_clients() {
        assert!(origin_allowed(
            Some("https://staging.example"),
            &["https://staging.example".to_string()]
        ));
        assert!(!origin_allowed(Some("https://staging.example"), &[]));
        assert!(origin_allowed(None, &[]));
    }
}
