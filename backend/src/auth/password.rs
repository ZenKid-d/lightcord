use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use argon2::password_hash::{rand_core::OsRng, SaltString};
use once_cell::sync::Lazy;
use std::sync::OnceLock;

/// Password rules (plan 4.11): 8..=72 Unicode scalar values.
/// 72 is a request-body ceiling, not an argon2 limit (72 chars can be up to 288 UTF-8 bytes).
pub const PASSWORD_MIN_CHARS: usize = 8;
pub const PASSWORD_MAX_CHARS: usize = 72;

pub fn validate_password(pw: &str) -> Result<(), &'static str> {
    let n = pw.chars().count();
    if n < PASSWORD_MIN_CHARS {
        return Err("password_too_short");
    }
    if n > PASSWORD_MAX_CHARS {
        return Err("password_too_long");
    }
    Ok(())
}

pub fn hash_password(pw: &str) -> Result<String, String> {
    validate_password(pw).map_err(|e| e.to_string())?;
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(pw.as_bytes(), &salt)
        .map(|h| h.to_string())
        .map_err(|e| format!("hash failed: {e}"))
}

pub fn verify_password(pw: &str, hash: &str) -> bool {
    match PasswordHash::new(hash) {
        Ok(parsed) => Argon2::default()
            .verify_password(pw.as_bytes(), &parsed)
            .is_ok(),
        Err(_) => false,
    }
}

/// Precomputed dummy hash for timing-equalized verification when no user/application exists.
static DUMMY_HASH: OnceLock<String> = OnceLock::new();
static DUMMY_HASH_LAZY: Lazy<String> = Lazy::new(|| {
    let salt = SaltString::generate(&mut OsRng);
    Argon2::default()
        .hash_password(b"dummy-password-for-timing", &salt)
        .map(|h| h.to_string())
        .unwrap_or_else(|_| "$argon2id$v=19$m=19456,t=2,p=1$ZHVtbXlzYWx0ZHVtbXk$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA".to_string())
});

pub fn dummy_hash() -> &'static str {
    DUMMY_HASH.get_or_init(|| DUMMY_HASH_LAZY.clone())
}

/// Always runs a real argon2 verification; result is ignored by callers on the no-user path.
pub fn verify_dummy(pw: &str) {
    let _ = verify_password(pw, dummy_hash());
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn hash_and_verify_roundtrip() {
        let h = hash_password("correct horse battery").unwrap();
        assert!(verify_password("correct horse battery", &h));
        assert!(!verify_password("wrong password!!", &h));
    }
    #[test]
    fn length_limits_chars_not_bytes() {
        assert!(validate_password("1234567").is_err());
        assert!(validate_password("12345678").is_ok());
        assert!(validate_password(&"а".repeat(72)).is_ok());
        assert!(validate_password(&"а".repeat(73)).is_err());
    }
    #[test]
    fn dummy_verify_runs() {
        verify_dummy("anything");
    }
}
