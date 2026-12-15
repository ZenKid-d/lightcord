//! Rate limiting (plan 4.4).
//! - IP: 10/min on ALL login attempts → 429 (only hard 429 on login).
//! - Account: counter of WRONG passwords only, 15-min window.
//!   From the 5th wrong attempt the *wrong-password* response is delayed
//!   1, 2, 4 … 30 s. A correct password is NEVER delayed and NEVER 429s
//!   because of someone else's attempts.
//!   Accepted timing-differential risk R23: response time distinguishes
//!   correct vs wrong password; an attacker without a valid password never
//!   gets 200. (The rejected "429 only for wrong" variant would be a strict
//!   oracle: 200 vs 429 without any grinding delay.)
//! - Register: 5/hour per IP. Ice-config 10/min per user. Invite preview 30/min per user.

use std::collections::HashMap;
use std::net::IpAddr;
use std::sync::Mutex;
use std::time::{Duration, Instant};

#[derive(Debug)]
struct Window {
    attempts: Vec<Instant>,
}

impl Window {
    fn prune(&mut self, window: Duration) {
        let now = Instant::now();
        self.attempts.retain(|t| now.duration_since(*t) < window);
    }
    fn count(&mut self, window: Duration) -> usize {
        self.prune(window);
        self.attempts.len()
    }
}

#[derive(Debug, Default)]
pub struct RateLimiter {
    ip_login: Mutex<HashMap<IpAddr, Window>>,
    ip_register: Mutex<HashMap<IpAddr, Window>>,
    account_wrong: Mutex<HashMap<String, Window>>,
    user_bucket: Mutex<HashMap<(uuid::Uuid, &'static str), Window>>,
}

const LOGIN_WINDOW: Duration = Duration::from_secs(60);
const REGISTER_WINDOW: Duration = Duration::from_secs(3600);
const ACCOUNT_WINDOW: Duration = Duration::from_secs(15 * 60);

impl RateLimiter {
    pub fn new() -> Self { Self::default() }

    fn hit(map: &Mutex<HashMap<IpAddr, Window>>, key: IpAddr, window: Duration) -> usize {
        let mut g = map.lock().unwrap();
        let w = g.entry(key).or_insert_with(|| Window { attempts: Vec::new() });
        w.prune(window);
        w.attempts.push(Instant::now());
        w.attempts.len()
    }

    /// Returns true if allowed ( records attempt ). IP login: 10/min.
    pub fn allow_ip_login(&self, ip: IpAddr) -> bool {
        Self::hit(&self.ip_login, ip, LOGIN_WINDOW) <= 10
    }
    pub fn allow_ip_register(&self, ip: IpAddr) -> bool {
        Self::hit(&self.ip_register, ip, REGISTER_WINDOW) <= 5
    }

    /// Record a WRONG password attempt for normalized account key; returns delay to apply (>=0s).
    pub fn record_wrong_password(&self, account_key: &str) -> Duration {
        let mut g = self.account_wrong.lock().unwrap();
        let w = g.entry(account_key.to_string()).or_insert_with(|| Window { attempts: Vec::new() });
        w.prune(ACCOUNT_WINDOW);
        w.attempts.push(Instant::now());
        let n = w.attempts.len() as u32;
        if n < 5 { return Duration::ZERO; }
        let exp = n - 5;
        Duration::from_secs((1u64 << exp.min(5)).min(30))
    }

    /// Success clears the wrong-password counter (legitimate login resets the window).
    pub fn clear_wrong_password(&self, account_key: &str) {
        if let Ok(mut g) = self.account_wrong.lock() {
            g.remove(account_key);
        }
    }

    pub fn wrong_count(&self, account_key: &str) -> usize {
        let mut g = self.account_wrong.lock().unwrap();
        match g.get_mut(account_key) {
            Some(w) => w.count(ACCOUNT_WINDOW),
            None => 0,
        }
    }

    pub fn allow_user_bucket(&self, user_id: uuid::Uuid, bucket: &'static str, limit: usize, window: Duration) -> bool {
        let mut g = self.user_bucket.lock().unwrap();
        let w = g.entry((user_id, bucket)).or_insert_with(|| Window { attempts: Vec::new() });
        w.prune(window);
        w.attempts.push(Instant::now());
        w.attempts.len() <= limit
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn ip_login_blocks_after_10() {
        let rl = RateLimiter::new();
        let ip: IpAddr = "203.0.113.7".parse().unwrap();
        for _ in 0..10 { assert!(rl.allow_ip_login(ip)); }
        assert!(!rl.allow_ip_login(ip));
    }
    #[test]
    fn account_delay_only_after_5_wrong() {
        let rl = RateLimiter::new();
        for _ in 0..4 { assert_eq!(rl.record_wrong_password("user"), Duration::ZERO); }
        assert_eq!(rl.record_wrong_password("user"), Duration::from_secs(1));
        assert_eq!(rl.record_wrong_password("user"), Duration::from_secs(2));
        assert_eq!(rl.record_wrong_password("user"), Duration::from_secs(4));
        rl.clear_wrong_password("user");
        assert_eq!(rl.wrong_count("user"), 0);
    }
    #[test]
    fn account_delay_caps_at_30() {
        let rl = RateLimiter::new();
        let mut last = Duration::ZERO;
        for _ in 0..20 { last = rl.record_wrong_password("botnet"); }
        assert_eq!(last, Duration::from_secs(30));
    }
}
