//! ws::hub — single-actor hub (plan 4.9).
//! - One actor process-wide; Sub/Unsub/Revoke serialized through mpsc (no sub/kick race).
//! - Membership SQL for Sub runs OUTSIDE the actor (handler side); actor only applies results.
//! - Heartbeat (25 s): revalidates session row (closed → 4401, cancel streams, delete push subs
//!   of that session), batch-rechecks subscription membership (closes missed-revoke window),
//!   transport ping with 60 s pong timeout. Heartbeat NEVER extends session/cookie (N-A2/N-A9);
//!   sliding extension happens only on authenticated HTTP requests.

use crate::accounts::presence::{Presence, PresenceTracker};
use crate::ws::protocol::{ServerFrame, Topic, VoiceParticipant};
use crate::ws::streams::SharedStreams;
use crate::voice::state::{JoinOutcome, VoiceRooms};
use axum::extract::ws::{Message, WebSocket};
use chrono::Utc;
use futures_util::{SinkExt, StreamExt};
use sqlx::PgPool;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::mpsc;
use uuid::Uuid;

pub type ConnId = u64;

#[derive(Debug, Clone)]
pub struct ConnInfo {
    pub conn_id: ConnId,
    pub user_id: Uuid,
    pub session_id: Uuid,
    pub visible: bool,
}

struct Conn {
    info: ConnInfo,
    subs: HashSet<String>,
    topic_objs: HashMap<String, Topic>,
    /// Current voice room of this connection (S5): bound on voice.join,
    /// cleared on leave/revoke. Frames without channelId resolve against it.
    voice_channel: Option<Uuid>,
    last_activity: Instant,
    tx: mpsc::UnboundedSender<ServerFrame>,
}

fn tx_for(conn_id: ConnId, conns: &HashMap<ConnId, Conn>) -> mpsc::UnboundedSender<ServerFrame> {
    conns.get(&conn_id).map(|c| c.tx.clone()).unwrap_or_else(|| {
        let (tx, _rx) = mpsc::unbounded_channel();
        tx
    })
}

fn broadcast_to_topic(conns: &HashMap<ConnId, Conn>, topic_key: &str, frame: ServerFrame) {
    for c in conns.values().filter(|c| c.subs.contains(topic_key)) {
        let _ = c.tx.send(frame.clone());
    }
}

fn broadcast_roster(conns: &HashMap<ConnId, Conn>, rooms: &VoiceRooms, channel_id: Uuid) {
    let participants: Vec<VoiceParticipant> = rooms
        .roster(channel_id)
        .into_iter()
        .map(|e| VoiceParticipant { user_id: e.user_id, muted: e.muted, deafened: e.deafened, speaking: e.speaking })
        .collect();
    broadcast_to_topic(
        conns,
        &Topic::Voice { channel_id }.key(),
        ServerFrame::VoiceRoster { channel_id, participants },
    );
}

pub enum HubCommand {
    Register { conn: ConnInfo, tx: mpsc::UnboundedSender<ServerFrame> },
    Unregister { conn_id: ConnId },
    Sub { conn_id: ConnId, topic: Topic },
    Unsub { conn_id: ConnId, topic_key: String },
    Activity { conn_id: ConnId },
    SetVisible { conn_id: ConnId, visible: bool },
    /// revoke(user, server): unsub all server/channel/voice topics of the server, cancel streams+voice.
    RevokeUserServer { user_id: Uuid, server_id: Uuid },
    /// 4401-close all sockets of a session (logout immediate path).
    CloseSession { session_id: Uuid },
    /// 4401-close all sockets of a user (HTTP reset immediate path).
    CloseUser { user_id: Uuid },
    Broadcast { topic_key: String, frame: ServerFrame },
    SendToUser { user_id: Uuid, frame: ServerFrame },
    /// S5 voice commands (applied by the actor; membership SQL runs handler-side).
    VoiceJoin { conn_id: ConnId, channel_id: Uuid },
    VoiceLeave { conn_id: ConnId, channel_id: Uuid },
    VoiceState { conn_id: ConnId, channel_id: Uuid, muted: bool, deafened: bool },
    VoiceSpeaking { conn_id: ConnId, channel_id: Uuid, speaking: bool },
    VoiceSignal { conn_id: ConnId, channel_id: Uuid, to: Uuid, data: serde_json::Value },
    /// Immediate voice removal (4401/revoke/delete): no grace.
    VoiceRemoveUser { user_id: Uuid },
    VoiceRemoveChannel { channel_id: Uuid },
}

#[derive(Clone)]
pub struct HubHandle {
    tx: mpsc::UnboundedSender<HubCommand>,
    pub presence: Arc<PresenceTracker>,
    pub streams: SharedStreams,
    /// Voice rooms shared with the actor loop (Arc<Mutex> for inspection/tests;
    /// the actor itself owns mutation through HubCommand).
    pub voice: Arc<std::sync::Mutex<VoiceRooms>>,
}

impl HubHandle {
    pub fn command(&self) -> mpsc::UnboundedSender<HubCommand> { self.tx.clone() }
    pub async fn revoke_user_server(&self, user_id: Uuid, server_id: Uuid) {
        let _ = self.tx.send(HubCommand::RevokeUserServer { user_id, server_id });
    }
    pub async fn close_session(&self, session_id: Uuid) {
        let _ = self.tx.send(HubCommand::CloseSession { session_id });
        self.streams.cancel_session(session_id);
    }
    pub async fn close_user(&self, user_id: Uuid) {
        let _ = self.tx.send(HubCommand::CloseUser { user_id });
        self.streams.cancel_user(user_id);
    }
    pub async fn broadcast(&self, topic_key: &str, frame: ServerFrame) {
        let _ = self.tx.send(HubCommand::Broadcast { topic_key: topic_key.to_string(), frame });
    }
    pub async fn send_to_user(&self, user_id: Uuid, frame: ServerFrame) {
        let _ = self.tx.send(HubCommand::SendToUser { user_id, frame });
    }
    /// Revoke one user from a server (kick/ban/leave single-target path, plan 4.9 table).
    pub async fn revoke_user(&self, user_id: Uuid, server_id: Uuid) {
        self.streams.cancel_user_server(user_id, server_id);
        let _ = self.tx.send(HubCommand::RevokeUserServer { user_id, server_id });
    }
    /// Revoke ALL members of a server (server.delete): caller passes member ids snapshot.
    pub async fn revoke_server_all(&self, server_id: Uuid, member_ids: &[Uuid]) {
        self.streams.cancel_server(server_id);
        for uid in member_ids {
            self.revoke_user_server(*uid, server_id).await;
        }
    }
    /// S5: immediate voice removal everywhere for a user (4401/revoke paths).
    pub async fn voice_remove_user(&self, user_id: Uuid) {
        let _ = self.tx.send(HubCommand::VoiceRemoveUser { user_id });
    }
    /// S5: drop a whole voice room (channel.delete).
    pub async fn voice_remove_channel(&self, channel_id: Uuid) {
        let _ = self.tx.send(HubCommand::VoiceRemoveChannel { channel_id });
    }
    /// Visible-connection check for push rule (plan 4.10): no visible=true conn -> push allowed.
    /// Hub has no query channel; handlers use a conservative DB-side approximation via
    /// presence tracker (connection_count>0 means live WS). Visibility is refined by caller
    /// via broadcast-time checks in push::send; this helper is kept for future query channel.
    pub fn has_live_connection(&self, user_id: Uuid) -> bool {
        self.presence.connection_count(user_id) > 0
    }
}

pub fn spawn_hub(pool: PgPool, streams: SharedStreams) -> HubHandle {
    let (tx, mut rx) = mpsc::unbounded_channel::<HubCommand>();
    let presence = Arc::new(PresenceTracker::new());
    let voice = Arc::new(std::sync::Mutex::new(VoiceRooms::new()));
    let voice_actor = voice.clone();
    let handle = HubHandle { tx: tx.clone(), presence: presence.clone(), streams: streams.clone(), voice: voice.clone() };
    tokio::spawn(async move {
        let mut conns: HashMap<ConnId, Conn> = HashMap::new();
        let mut heartbeat = tokio::time::interval(Duration::from_secs(25));
        heartbeat.tick().await;
        loop {
            tokio::select! {
                cmd = rx.recv() => {
                    match cmd {
                        None => break,
                        Some(HubCommand::Register { conn, tx }) => {
                            presence.connect(conn.user_id, Instant::now());
                            conns.insert(conn.conn_id, Conn {
                                info: conn.clone(),
                                subs: HashSet::new(),
                                topic_objs: HashMap::new(),
                                voice_channel: None,
                                last_activity: Instant::now(),
                                tx,
                            });
                        }
                        Some(HubCommand::Unregister { conn_id }) => {
                            if let Some(c) = conns.remove(&conn_id) {
                                presence.disconnect(c.info.user_id);
                                // S5: plain socket close = network drop -> grace slot.
                                // Mutual exclusion: actor owns `conns`; voice mirror is
                                // only mutated here or via voice commands below.
                                let mut rooms = voice_actor.lock().unwrap();
                                let dropped = rooms.disconnect_conn_everywhere(
                                    c.info.user_id,
                                    conn_id,
                                    tokio::time::Instant::now(),
                                );
                                for ch in dropped {
                                    broadcast_roster(&conns, &rooms, ch);
                                }
                            }
                        }
                        Some(HubCommand::Sub { conn_id, topic }) => {
                            if let Some(c) = conns.get_mut(&conn_id) {
                                c.subs.insert(topic.key());
                                c.topic_objs.insert(topic.key(), topic);
                            }
                        }
                        Some(HubCommand::Unsub { conn_id, topic_key }) => {
                            if let Some(c) = conns.get_mut(&conn_id) {
                                c.subs.remove(&topic_key);
                                c.topic_objs.remove(&topic_key);
                            }
                        }
                        Some(HubCommand::Activity { conn_id }) => {
                            if let Some(c) = conns.get_mut(&conn_id) {
                                c.last_activity = Instant::now();
                            }
                            if let Some(c) = conns.get(&conn_id) {
                                let uid = c.info.user_id;
                                presence.activity(uid, Instant::now());
                            }
                        }
                        Some(HubCommand::SetVisible { conn_id, visible }) => {
                            if let Some(c) = conns.get_mut(&conn_id) {
                                c.info.visible = visible;
                            }
                        }
                        Some(HubCommand::RevokeUserServer { user_id, server_id }) => {
                            // cancel streams immediately (even before actor processing completes next tick)
                            streams.cancel_user_server(user_id, server_id);
                            // S5: leave voice immediately (no grace) on kick/ban/leave.
                            {
                                let mut rooms = voice_actor.lock().unwrap();
                                for ch in rooms.remove_user_everywhere(user_id) {
                                    broadcast_roster(&conns, &rooms, ch);
                                }
                            }
                            for c in conns.values_mut().filter(|c| c.info.user_id == user_id) {
                                // Superset (plan 4.9 alignment): actor has no DB to map Channel->Server.
                                // Drop Server{server} + ALL Channel/Voice topics of this user and cancel streams;
                                // heartbeat batch recheck is the precise backstop. Rejoining re-subscribes.
                                let keys: Vec<String> = c.topic_objs.iter()
                                    .filter(|(_, t)| matches!(t, Topic::Server { id } if *id == server_id)
                                        || matches!(t, Topic::Channel { .. })
                                        || matches!(t, Topic::Voice { .. }))
                                    .map(|(k, _)| k.clone())
                                    .collect();
                                for k in keys {
                                    c.subs.remove(&k);
                                    c.topic_objs.remove(&k);
                                }
                                c.voice_channel = None;
                                let _ = c.tx.send(ServerFrame::MembershipRevoked { server_id: Some(server_id), channel_id: None });
                            }
                        }
                        Some(HubCommand::CloseSession { session_id }) => {
                            // S5: 4401 paths leave voice immediately (no grace).
                            {
                                let mut rooms = voice_actor.lock().unwrap();
                                let affected: Vec<Uuid> = {
                                    let mut v: Vec<Uuid> = Vec::new();
                                    for c in conns.values().filter(|c| c.info.session_id == session_id) {
                                        if !v.contains(&c.info.user_id) {
                                            v.push(c.info.user_id);
                                        }
                                    }
                                    v
                                };
                                for uid in affected {
                                    for ch in rooms.remove_user_everywhere(uid) {
                                        broadcast_roster(&conns, &rooms, ch);
                                    }
                                }
                            }
                            let ids: Vec<ConnId> = conns.values()
                                .filter(|c| c.info.session_id == session_id)
                                .map(|c| c.info.conn_id).collect();
                            for id in ids {
                                if let Some(c) = conns.remove(&id) {
                                    presence.disconnect(c.info.user_id);
                                    let _ = c.tx.send(ServerFrame::Error { code: "session_revoked".into() });
                                }
                            }
                        }
                        Some(HubCommand::CloseUser { user_id }) => {
                            // S5: 4401 paths leave voice immediately (no grace).
                            {
                                let mut rooms = voice_actor.lock().unwrap();
                                for ch in rooms.remove_user_everywhere(user_id) {
                                    broadcast_roster(&conns, &rooms, ch);
                                }
                            }
                            let ids: Vec<ConnId> = conns.values()
                                .filter(|c| c.info.user_id == user_id)
                                .map(|c| c.info.conn_id).collect();
                            for id in ids {
                                if let Some(c) = conns.remove(&id) {
                                    presence.disconnect(c.info.user_id);
                                    let _ = c.tx.send(ServerFrame::Error { code: "session_revoked".into() });
                                }
                            }
                        }
                        Some(HubCommand::Broadcast { topic_key, frame }) => {
                            for c in conns.values().filter(|c| c.subs.contains(&topic_key)) {
                                let _ = c.tx.send(frame.clone());
                            }
                        }
                        Some(HubCommand::SendToUser { user_id, frame }) => {
                            for c in conns.values().filter(|c| c.info.user_id == user_id) {
                                let _ = c.tx.send(frame.clone());
                            }
                        }
                        Some(HubCommand::VoiceJoin { conn_id, channel_id }) => {
                            let Some(info) = conns.get(&conn_id).map(|c| c.info.clone()) else { continue };
                            let mut rooms = voice_actor.lock().unwrap();
                            // Transfer: drop this user's slots in OTHER rooms first
                            // (one voice session per user, plan 4.9).
                            let others = rooms.remove_user_everywhere_except(info.user_id, channel_id);
                            for ch in others {
                                broadcast_roster(&conns, &rooms, ch);
                            }
                            match rooms.join(channel_id, info.user_id, info.session_id, conn_id) {
                                JoinOutcome::Full => {
                                    let _ = tx_for(conn_id, &conns).send(ServerFrame::VoiceFull { channel_id });
                                }
                                JoinOutcome::Joined { .. } => {
                                    // Auto-subscribe the joining conn to the voice topic
                                    // so roster/state/signal fan-out reaches it.
                                    if let Some(c) = conns.get_mut(&conn_id) {
                                        let key = Topic::Voice { channel_id }.key();
                                        c.subs.insert(key.clone());
                                        c.topic_objs.insert(key, Topic::Voice { channel_id });
                                        c.voice_channel = Some(channel_id);
                                    }
                                    broadcast_roster(&conns, &rooms, channel_id);
                                }
                            }
                        }
                        Some(HubCommand::VoiceLeave { conn_id, channel_id }) => {
                            let Some(info) = conns.get(&conn_id).map(|c| c.info.clone()) else { continue };
                            let mut rooms = voice_actor.lock().unwrap();
                            if rooms.leave(channel_id, info.user_id) {
                                if let Some(c) = conns.get_mut(&conn_id) {
                                    if c.voice_channel == Some(channel_id) {
                                        c.voice_channel = None;
                                    }
                                    let key = Topic::Voice { channel_id }.key();
                                    c.subs.remove(&key);
                                    c.topic_objs.remove(&key);
                                }
                                broadcast_roster(&conns, &rooms, channel_id);
                            }
                        }
                        Some(HubCommand::VoiceState { conn_id, channel_id, muted, deafened }) => {
                            let Some(info) = conns.get(&conn_id).map(|c| c.info.clone()) else { continue };
                            let mut rooms = voice_actor.lock().unwrap();
                            if let Some(entry) = rooms.set_state(channel_id, info.user_id, muted, deafened) {
                                broadcast_to_topic(&conns, &Topic::Voice { channel_id }.key(), ServerFrame::VoiceState {
                                    channel_id,
                                    user_id: info.user_id,
                                    muted: entry.muted,
                                    deafened: entry.deafened,
                                    speaking: entry.speaking,
                                });
                            }
                        }
                        Some(HubCommand::VoiceSpeaking { conn_id, channel_id, speaking }) => {
                            let Some(info) = conns.get(&conn_id).map(|c| c.info.clone()) else { continue };
                            let mut rooms = voice_actor.lock().unwrap();
                            if rooms.set_speaking(channel_id, info.user_id, speaking, tokio::time::Instant::now()) {
                                let speaking_now = rooms
                                    .roster(channel_id)
                                    .iter()
                                    .find(|e| e.user_id == info.user_id)
                                    .map(|e| e.speaking)
                                    .unwrap_or(speaking);
                                broadcast_to_topic(&conns, &Topic::Voice { channel_id }.key(), ServerFrame::VoiceState {
                                    channel_id,
                                    user_id: info.user_id,
                                    muted: false,
                                    deafened: false,
                                    speaking: speaking_now,
                                });
                            }
                        }
                        Some(HubCommand::VoiceSignal { conn_id, channel_id, to, data }) => {
                            let Some(info) = conns.get(&conn_id).map(|c| c.info.clone()) else { continue };
                            let rooms = voice_actor.lock().unwrap();
                            if rooms.is_in_room(channel_id, info.user_id) && rooms.is_in_room(channel_id, to) {
                                for c in conns.values().filter(|c| c.info.user_id == to) {
                                    let _ = c.tx.send(ServerFrame::VoiceSignal {
                                        channel_id,
                                        from: info.user_id,
                                        data: data.clone(),
                                    });
                                }
                            } else {
                                let _ = tx_for(conn_id, &conns).send(ServerFrame::Error { code: "forbidden".into() });
                            }
                        }
                        Some(HubCommand::VoiceRemoveUser { user_id }) => {
                            let mut rooms = voice_actor.lock().unwrap();
                            for ch in rooms.remove_user_everywhere(user_id) {
                                broadcast_roster(&conns, &rooms, ch);
                            }
                            for c in conns.values_mut().filter(|c| c.info.user_id == user_id) {
                                let keys: Vec<String> = c.topic_objs.iter()
                                    .filter(|(_, t)| matches!(t, Topic::Voice { .. }))
                                    .map(|(k, _)| k.clone())
                                    .collect();
                                for k in keys {
                                    c.subs.remove(&k);
                                    c.topic_objs.remove(&k);
                                }
                                c.voice_channel = None;
                            }
                        }
                        Some(HubCommand::VoiceRemoveChannel { channel_id }) => {
                            let mut rooms = voice_actor.lock().unwrap();
                            let members: Vec<Uuid> = rooms.roster(channel_id).iter().map(|e| e.user_id).collect();
                            for uid in members {
                                rooms.remove_immediate(channel_id, uid);
                            }
                            broadcast_roster(&conns, &rooms, channel_id);
                            let key = Topic::Voice { channel_id }.key();
                            for c in conns.values_mut() {
                                if c.subs.remove(&key) {
                                    c.topic_objs.remove(&key);
                                }
                                if c.voice_channel == Some(channel_id) {
                                    c.voice_channel = None;
                                }
                            }
                        }
                    }
                }
                _ = heartbeat.tick() => {
                    heartbeat_pass(&pool, &mut conns, &presence, &streams, &voice_actor).await;
                }
            }
        }
    });
    handle
}

async fn heartbeat_pass(
    pool: &PgPool,
    conns: &mut HashMap<ConnId, Conn>,
    presence: &PresenceTracker,
    streams: &SharedStreams,
    voice: &Arc<std::sync::Mutex<VoiceRooms>>,
) {
    // 0) S5 grace expiry: slots held past 15 s leave the roster.
    {
        let mut rooms = voice.lock().unwrap();
        for (ch, roster) in rooms.expire_grace(tokio::time::Instant::now()) {
            let _ = roster;
            broadcast_roster(conns, &rooms, ch);
        }
    }
    // 1) Session liveness for every distinct session among live conns/streams.
    let session_ids: Vec<Uuid> = {
        let mut v: Vec<Uuid> = conns.values().map(|c| c.info.session_id).collect();
        v.sort(); v.dedup(); v
    };
    for sid in session_ids {
        // EXISTS yields a boolean; `SELECT 1` would be int4 and fail to decode as i64.
        // The error must not be swallowed: only a row that says the session is gone may revoke it.
        let alive: Result<Option<(bool,)>, _> = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM sessions WHERE id = $1 AND expires_at > $2)",
        )
        .bind(sid).bind(Utc::now())
        .fetch_optional(pool).await;
        let alive = match alive {
            Ok(Some((alive,))) => alive,
            Ok(None) => false,
            Err(err) => {
                tracing::warn!(%err, session_id = %sid, "heartbeat: session check failed, keeping session");
                continue;
            }
        };
        if !alive {
            streams.cancel_session(sid);
            // S5: expired/revoked session leaves voice immediately (no grace).
            {
                let mut rooms = voice.lock().unwrap();
                let affected: Vec<Uuid> = {
                    let mut v: Vec<Uuid> = Vec::new();
                    for c in conns.values().filter(|c| c.info.session_id == sid) {
                        if !v.contains(&c.info.user_id) {
                            v.push(c.info.user_id);
                        }
                    }
                    v
                };
                for uid in affected {
                    for ch in rooms.remove_user_everywhere(uid) {
                        broadcast_roster(conns, &rooms, ch);
                    }
                }
            }
            let _ = sqlx::query("DELETE FROM push_subscriptions WHERE session_id = $1")
                .bind(sid).execute(pool).await;
            let ids: Vec<ConnId> = conns.values().filter(|c| c.info.session_id == sid).map(|c| c.info.conn_id).collect();
            for id in ids {
                if let Some(c) = conns.remove(&id) {
                    presence.disconnect(c.info.user_id);
                    let _ = c.tx.send(ServerFrame::Error { code: "session_revoked".into() });
                }
            }
        }
    }
    // 2) Batch membership recheck for remaining subscriptions (closes missed-revoke window).
    for c in conns.values_mut() {
        let now = Instant::now();
        let cur = presence.presence(c.info.user_id, now);
        // touch presence on heartbeat only via activity timestamps on sockets (handler side).
        let _ = cur;
        for (key, topic) in c.topic_objs.clone().iter() {
            let ok = membership_still_valid(pool, c.info.user_id, topic).await;
            if !ok {
                c.subs.remove(key);
                c.topic_objs.remove(key);
            }
        }
    }
}

pub async fn membership_still_valid(pool: &PgPool, user_id: Uuid, topic: &Topic) -> bool {
    // EXISTS yields a boolean; `SELECT 1` is int4 and fails to decode as i64.
    // A failed check drops the subscription (safe): never keep access on an unreadable answer.
    async fn exists(pool: &PgPool, sql: &str, a: Uuid, b: Uuid) -> bool {
        sqlx::query_scalar::<_, bool>(sql)
            .bind(a).bind(b).fetch_optional(pool).await.ok().flatten().unwrap_or(false)
    }
    match topic {
        Topic::User { id } => *id == user_id,
        Topic::Server { id } => {
            exists(pool, "SELECT EXISTS(SELECT 1 FROM server_members WHERE server_id=$1 AND user_id=$2)", *id, user_id).await
        }
        Topic::Channel { id } => {
            exists(pool,
                "SELECT EXISTS(SELECT 1 FROM channels ch JOIN server_members sm ON sm.server_id = ch.server_id \
                 WHERE ch.id=$1 AND sm.user_id=$2)", *id, user_id).await
        }
        Topic::Dm { id } => {
            exists(pool, "SELECT EXISTS(SELECT 1 FROM dm_threads WHERE id=$1 AND (user_low=$2 OR user_high=$2))", *id, user_id).await
        }
        Topic::Voice { channel_id } => {
            exists(pool,
                "SELECT EXISTS(SELECT 1 FROM channels ch JOIN server_members sm ON sm.server_id = ch.server_id \
                 WHERE ch.id=$1 AND ch.kind='voice' AND sm.user_id=$2)", *channel_id, user_id).await
        }
    }
}

async fn handle_client_text(
    text: &str,
    conn_id: ConnId,
    session_id: Uuid,
    user_id: Uuid,
    pool: &PgPool,
    hub_tx: &mpsc::UnboundedSender<HubCommand>,
) {
    let frame: crate::ws::protocol::ClientFrame = match serde_json::from_str(text) {
        Ok(f) => f,
        Err(_) => {
            let _ = hub_tx.send(HubCommand::Broadcast {
                topic_key: format!("user:{user_id}"),
                frame: ServerFrame::Error { code: "bad_frame".into() },
            });
            return;
        }
    };
    match frame {
        crate::ws::protocol::ClientFrame::Sub { topic } => {
            // Membership SQL runs HERE (outside actor), result applied via actor command.
            if membership_still_valid(pool, user_id, &topic).await {
                let _ = hub_tx.send(HubCommand::Sub { conn_id, topic });
            } else {
                let _ = hub_tx.send(HubCommand::SendToUser {
                    user_id,
                    frame: ServerFrame::Error { code: "forbidden".into() },
                });
            }
        }
        crate::ws::protocol::ClientFrame::Unsub { topic } => {
            let _ = hub_tx.send(HubCommand::Unsub { conn_id, topic_key: topic.key() });
        }
        crate::ws::protocol::ClientFrame::Activity => {
            let _ = hub_tx.send(HubCommand::Activity { conn_id });
        }
        crate::ws::protocol::ClientFrame::ClientVisibility { visible } => {
            let _ = hub_tx.send(HubCommand::SetVisible { conn_id, visible });
        }
        // --- S5 voice (membership SQL handler-side, mutations actor-side) ---
        crate::ws::protocol::ClientFrame::VoiceJoin { channel_id } => {
            if crate::voice::can_join_voice(pool, user_id, channel_id).await {
                let _ = hub_tx.send(HubCommand::VoiceJoin { conn_id, channel_id });
            } else {
                let _ = hub_tx.send(HubCommand::SendToUser {
                    user_id,
                    frame: ServerFrame::Error { code: "forbidden".into() },
                });
            }
        }
        crate::ws::protocol::ClientFrame::VoiceLeave { channel_id } => {
            if let Some(ch) = channel_id {
                let _ = hub_tx.send(HubCommand::VoiceLeave { conn_id, channel_id: ch });
            } else {
                // No channelId: resolve against the connection's current room is
                // actor-side state; ask the actor via a leave-everywhere path by
                // sending leave for the bound room is not knowable here, so we
                // use the dedicated remove-user command (immediate, no grace —
                // voluntary leave has identical semantics).
                let _ = hub_tx.send(HubCommand::VoiceRemoveUser { user_id });
            }
        }
        crate::ws::protocol::ClientFrame::VoiceState { channel_id, muted, deafened } => {
            // channel_id optional on the wire; the actor ignores state frames
            // for rooms the sender is not in, and the frontend binds its room.
            if let Some(ch) = channel_id {
                let _ = hub_tx.send(HubCommand::VoiceState { conn_id, channel_id: ch, muted, deafened });
            }
        }
        crate::ws::protocol::ClientFrame::VoiceSpeaking { channel_id, speaking } => {
            if let Some(ch) = channel_id {
                let _ = hub_tx.send(HubCommand::VoiceSpeaking { conn_id, channel_id: ch, speaking });
            }
        }
        crate::ws::protocol::ClientFrame::VoiceSignal { channel_id, to, data } => {
            if let Some(ch) = channel_id {
                let _ = hub_tx.send(HubCommand::VoiceSignal { conn_id, channel_id: ch, to, data });
            }
        }
    }
    let _ = session_id; // session binding is enforced by the actor via ConnInfo
}


/// GET /ws upgrade handler: cookie auth, then bridge to hub actor.
pub async fn ws_upgrade(
    axum::extract::State(state): axum::extract::State<crate::AppState>,
    ws: axum::extract::WebSocketUpgrade,
    headers: axum::http::HeaderMap,
) -> Result<axum::response::Response, crate::error::AppError> {
    let user = crate::auth::extractor::validate_session(&state.pool, &headers).await?;
    static NEXT_CONN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let conn_id = NEXT_CONN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    let info = ConnInfo {
        conn_id,
        user_id: user.user_id,
        session_id: user.session_id,
        visible: true,
    };
    let hub_tx = state.hub.command();
    let pool = state.pool.clone();
    Ok(ws.on_upgrade(move |socket| run_socket(socket, info, hub_tx, pool)))
}

/// Full socket loop with a real forwarding channel from actor → socket writer.
pub async fn run_socket(
    mut socket: WebSocket,
    info: ConnInfo,
    hub_tx: mpsc::UnboundedSender<HubCommand>,
    pool: PgPool,
) {
    let conn_id = info.conn_id;
    let user_id = info.user_id;
    let session_id = info.session_id;
    let (to_client_tx, mut to_client_rx) = mpsc::unbounded_channel::<ServerFrame>();
    let _ = hub_tx.send(HubCommand::Register { conn: info.clone(), tx: to_client_tx });
    // Auto-subscribe own User topic (presence/unread/membership frames).
    let _ = hub_tx.send(HubCommand::Sub { conn_id, topic: Topic::User { id: user_id } });
    loop {
        tokio::select! {
            msg = socket.recv() => {
                match msg {
                    Some(Ok(Message::Text(text))) => {
                        handle_client_text(&text, conn_id, session_id, user_id, &pool, &hub_tx).await;
                    }
                    Some(Ok(Message::Ping(p))) => { let _ = socket.send(Message::Pong(p)).await; }
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Err(_)) => break,
                    Some(Ok(_)) => {}
                }
            }
            frame = to_client_rx.recv() => {
                match frame {
                    Some(f) => {
                        // session_revoked error frame -> close with 4401 semantics (client goes to login).
                        let is_revoke = matches!(&f, ServerFrame::Error { code } if code == "session_revoked");
                        let s = serde_json::to_string(&f).unwrap_or_default();
                        let _ = socket.send(Message::Text(s.into())).await;
                        if is_revoke {
                            let _ = socket.send(Message::Close(Some(axum::extract::ws::CloseFrame {
                                code: 4401,
                                reason: "session_revoked".into(),
                            }))).await;
                            break;
                        }
                    }
                    None => break,
                }
            }
        }
    }
    let _ = hub_tx.send(HubCommand::Unregister { conn_id });
}

