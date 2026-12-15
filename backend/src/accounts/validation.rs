use regex::Regex;
use std::sync::OnceLock;

fn nickname_re() -> &'static Regex {
    static RE: OnceLock<Regex> = OnceLock::new();
    RE.get_or_init(|| Regex::new(r"^[\p{L}\p{N}_.\-]{2,32}$").unwrap())
}

pub fn valid_nickname(n: &str) -> bool {
    nickname_re().is_match(n)
}

pub fn valid_email(e: &str) -> bool {
    // Minimal RFC-ish check; citext unique handles the rest.
    if e.len() > 254 || e.chars().count() < 3 { return false; }
    let mut parts = e.splitn(2, '@');
    let (local, domain) = match (parts.next(), parts.next()) {
        (Some(l), Some(d)) if !l.is_empty() && !d.is_empty() && !e.matches('@').count().gt(&1) => (l, d),
        _ => return false,
    };
    let _ = (local, domain);
    e.contains('.') && !e.starts_with('.') && !e.ends_with('.') && !e.contains("..")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn nickname_rules() {
        assert!(valid_nickname("иван_2024"));
        assert!(valid_nickname("a.b-c_d"));
        assert!(!valid_nickname("a"));
        assert!(!valid_nickname("bad name!"));
        assert!(!valid_nickname(&"x".repeat(33)));
    }
    #[test]
    fn email_rules() {
        assert!(valid_email("ivan@example.com"));
        assert!(!valid_email("no-at-sign"));
        assert!(!valid_email("a@b"));
    }
}
