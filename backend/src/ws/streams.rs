//! ws::streams — CancellationToken registry for attachment download streams (plan 4.9, Блок2).
//! Each GET /api/attachments/{id} registers a token bound to (session_id, scope).
//! Hub revoke (logout/reset/kick/...) cancels matching tokens; S4 stream loop checks via select!.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tokio_util::sync::CancellationToken;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct StreamScope {
    pub session_id: Uuid,
    pub user_id: Uuid,
    pub server_id: Option<Uuid>,
    pub channel_id: Option<Uuid>,
    pub dm_thread_id: Option<Uuid>,
}

pub type StreamId = u64;

#[derive(Default)]
pub struct StreamRegistry {
    next: std::sync::atomic::AtomicU64,
    streams: Mutex<HashMap<StreamId, (StreamScope, CancellationToken)>>,
}

impl StreamRegistry {
    pub fn new() -> Self { Self::default() }

    pub fn register(&self, scope: StreamScope) -> (StreamId, CancellationToken) {
        let id = self.next.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
        let token = CancellationToken::new();
        self.streams.lock().unwrap().insert(id, (scope, token.clone()));
        (id, token)
    }

    pub fn finish(&self, id: StreamId) {
        self.streams.lock().unwrap().remove(&id);
    }

    pub fn active_count(&self) -> usize {
        self.streams.lock().unwrap().len()
    }

    /// Cancel streams of one session (logout / expiry heartbeat).
    pub fn cancel_session(&self, session_id: Uuid) -> usize {
        self.cancel_where(|s| s.session_id == session_id)
    }
    pub fn cancel_user(&self, user_id: Uuid) -> usize {
        self.cancel_where(|s| s.user_id == user_id)
    }
    pub fn cancel_user_server(&self, user_id: Uuid, server_id: Uuid) -> usize {
        self.cancel_where(|s| s.user_id == user_id && s.server_id == Some(server_id))
    }
    pub fn cancel_server(&self, server_id: Uuid) -> usize {
        self.cancel_where(|s| s.server_id == Some(server_id))
    }
    pub fn cancel_channel(&self, channel_id: Uuid) -> usize {
        self.cancel_where(|s| s.channel_id == Some(channel_id))
    }

    fn cancel_where<F: Fn(&StreamScope) -> bool>(&self, pred: F) -> usize {
        let mut n = 0;
        let mut g = self.streams.lock().unwrap();
        for (_, (scope, tok)) in g.iter() {
            if pred(scope) {
                tok.cancel();
                n += 1;
            }
        }
        n
    }
}

pub type SharedStreams = Arc<StreamRegistry>;

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cancel_by_session_only_affects_that_session() {
        let reg = StreamRegistry::new();
        let s1 = Uuid::new_v4();
        let s2 = Uuid::new_v4();
        let scope = |sid| StreamScope { session_id: sid, user_id: Uuid::new_v4(), server_id: None, channel_id: None, dm_thread_id: None };
        let (_id1, t1) = reg.register(scope(s1));
        let (_id2, t2) = reg.register(scope(s2));
        assert_eq!(reg.cancel_session(s1), 1);
        assert!(t1.is_cancelled());
        assert!(!t2.is_cancelled());
    }
}
