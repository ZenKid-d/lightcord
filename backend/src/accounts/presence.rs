//! accounts::presence — presence state machine (plan 3.2 unit tests).
//! online = has live WS connections; idle = no activity for 5 minutes;
//! offline = no connections. Activity = any client WS frame or authenticated HTTP request.

use std::collections::HashMap;
use std::time::{Duration, Instant};
use uuid::Uuid;

pub const IDLE_AFTER: Duration = Duration::from_secs(5 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Presence {
    Online,
    Idle,
    Offline,
}

impl Presence {
    pub fn as_str(&self) -> &'static str {
        match self { Self::Online => "online", Self::Idle => "idle", Self::Offline => "offline" }
    }
}

#[derive(Debug, Default, Clone)]
pub struct PresenceEntry {
    pub connections: usize,
    pub last_activity: Option<Instant>,
}

#[derive(Debug, Default)]
pub struct PresenceTracker {
    map: MutexMap,
}

// Small wrapper so unit tests can inject time without tokio::time::pause complexity.
type MutexMap = std::sync::Mutex<HashMap<Uuid, PresenceEntry>>;

impl PresenceTracker {
    pub fn new() -> Self { Self { map: MutexMap::default() } }

    pub fn connect(&self, user_id: Uuid, now: Instant) {
        let mut g = self.map.lock().unwrap();
        let e = g.entry(user_id).or_default();
        e.connections += 1;
        e.last_activity = Some(now);
    }
    pub fn disconnect(&self, user_id: Uuid) {
        let mut g = self.map.lock().unwrap();
        if let Some(e) = g.get_mut(&user_id) {
            e.connections = e.connections.saturating_sub(1);
            if e.connections == 0 { e.last_activity = None; }
        }
    }
    pub fn activity(&self, user_id: Uuid, now: Instant) {
        let mut g = self.map.lock().unwrap();
        if let Some(e) = g.get_mut(&user_id) {
            e.last_activity = Some(now);
        }
    }
    pub fn presence(&self, user_id: Uuid, now: Instant) -> Presence {
        let g = self.map.lock().unwrap();
        match g.get(&user_id) {
            Some(e) if e.connections > 0 => match e.last_activity {
                Some(t) if now.duration_since(t) >= IDLE_AFTER => Presence::Idle,
                _ => Presence::Online,
            },
            _ => Presence::Offline,
        }
    }
    pub fn connection_count(&self, user_id: Uuid) -> usize {
        self.map.lock().unwrap().get(&user_id).map(|e| e.connections).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn online_idle_offline_transitions() {
        let tr = PresenceTracker::new();
        let u = Uuid::new_v4();
        let t0 = Instant::now();
        assert_eq!(tr.presence(u, t0), Presence::Offline);
        tr.connect(u, t0);
        assert_eq!(tr.presence(u, t0), Presence::Online);
        assert_eq!(tr.presence(u, t0 + Duration::from_secs(4 * 60)), Presence::Online);
        assert_eq!(tr.presence(u, t0 + Duration::from_secs(6 * 60)), Presence::Idle);
        tr.activity(u, t0 + Duration::from_secs(6 * 60));
        assert_eq!(tr.presence(u, t0 + Duration::from_secs(6 * 60)), Presence::Online);
        tr.disconnect(u);
        assert_eq!(tr.presence(u, t0 + Duration::from_secs(6 * 60)), Presence::Offline);
    }
}
