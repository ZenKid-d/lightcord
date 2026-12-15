use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use rand::RngCore;
use sha2::{Digest, Sha256};

pub const SESSION_COOKIE: &str = "lc_session";
pub const SESSION_TTL_DAYS: i64 = 30;
pub const SLIDING_THRESHOLD_DAYS: i64 = 15;

pub fn generate_token() -> String {
    let mut buf = [0u8; 32];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

pub fn hash_token(token: &str) -> Vec<u8> {
    let mut h = Sha256::new();
    h.update(token.as_bytes());
    h.finalize().to_vec()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn token_is_43_char_base64url_and_hash_differs() {
        let t = generate_token();
        assert_eq!(t.len(), 43);
        assert_ne!(hash_token(&t), t.as_bytes());
        assert_eq!(hash_token(&t).len(), 32);
    }
    #[test]
    fn tokens_differ() {
        assert_ne!(generate_token(), generate_token());
    }
}
