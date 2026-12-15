//! voice::state — in-memory voice rooms (plan 4.9, S5).
//!
//! Rooms live only in process memory and are never written to Postgres.
//! One participant slot per user: joining from another tab/connection transfers
//! the existing slot to the new connection/session. Capacity is 6; the 7th
//! distinct user gets `voice.full`.
//!
//! Grace semantics (exactly one grace value: 15 s):
//! - a *network* drop (WS closes without session revocation) marks the
//!   participant disconnected and keeps the slot for [`GRACE`]; a rejoin
//!   inside the window restores the same slot without a duplicate;
//! - after the grace window the slot is released and a fresh roster is
//!   broadcast without the participant;
//! - revocation (4401 session close, kick/ban/leave, server/channel delete)
//!   removes the participant immediately, no grace.
//!
//! Time is injected via [`VoiceRooms::tick`] (`now` parameter) so tests can
//! use `tokio::time::pause`/manual instants; expiry is only applied on tick
//! or on the next join/state mutation, which is also what the hub drives.

use std::collections::HashMap;
use std::time::Duration;
use uuid::Uuid;

pub const MAX_PARTICIPANTS: usize = 6;
pub const GRACE: Duration = Duration::from_secs(15);
/// Minimum spacing between accepted `voice.speaking` updates per participant.
pub const SPEAKING_MIN_INTERVAL: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Participant {
    pub user_id: Uuid,
    pub session_id: Uuid,
    pub conn_id: u64,
    pub muted: bool,
    pub deafened: bool,
    pub speaking: bool,
    /// Set on network drop; cleared on rejoin. `None` = connected.
    pub disconnected_at: Option<tokio::time::Instant>,
}

impl Participant {
    pub fn new(user_id: Uuid, session_id: Uuid, conn_id: u64) -> Self {
        Self {
            user_id,
            session_id,
            conn_id,
            muted: false,
            deafened: false,
            speaking: false,
            disconnected_at: None,
        }
    }
    pub fn is_connected(&self) -> bool {
        self.disconnected_at.is_none()
    }
    /// Roster wire shape (plan 4.9): disconnected-in-grace participants stay
    /// listed until grace expiry, matching "slot held" semantics.
    pub fn roster_entry(&self) -> RosterEntry {
        RosterEntry {
            user_id: self.user_id,
            muted: self.muted,
            deafened: self.deafened,
            speaking: self.speaking && self.is_connected(),
        }
    }
}

/// One roster row as broadcast in `voice.roster`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RosterEntry {
    pub user_id: Uuid,
    pub muted: bool,
    pub deafened: bool,
    pub speaking: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum JoinOutcome {
    /// Caller is now in the room (fresh join or transfer/restore).
    Joined { transferred: bool },
    /// Room already holds 6 distinct users.
    Full,
}

#[derive(Debug, Default)]
struct Room {
    participants: Vec<Participant>,
    /// Last accepted speaking update per user (server-side throttle).
    speaking_at: HashMap<Uuid, tokio::time::Instant>,
}

impl Room {
    fn roster(&self) -> Vec<RosterEntry> {
        self.participants.iter().map(|p| p.roster_entry()).collect()
    }
    fn position(&self, user_id: Uuid) -> Option<usize> {
        self.participants.iter().position(|p| p.user_id == user_id)
    }
    fn contains(&self, user_id: Uuid) -> bool {
        self.position(user_id).is_some()
    }
}

/// All voice rooms of this process, keyed by voice channel id.
#[derive(Debug, Default)]
pub struct VoiceRooms {
    rooms: HashMap<Uuid, Room>,
}

impl VoiceRooms {
    pub fn new() -> Self {
        Self::default()
    }

    /// Number of distinct participants currently holding a slot (incl. grace).
    pub fn participant_count(&self, channel_id: Uuid) -> usize {
        self.rooms.get(&channel_id).map(|r| r.participants.len()).unwrap_or(0)
    }

    pub fn roster(&self, channel_id: Uuid) -> Vec<RosterEntry> {
        self.rooms.get(&channel_id).map(|r| r.roster()).unwrap_or_default()
    }

    pub fn is_in_room(&self, channel_id: Uuid, user_id: Uuid) -> bool {
        self.rooms.get(&channel_id).map(|r| r.contains(user_id)).unwrap_or(false)
    }

    /// Join (or re-join from another connection/tab) a room.
    ///
    /// - Existing slot for this user (connected or in grace): transfer it to
    ///   the new conn/session, clear disconnect, keep mute/deafen state.
    /// - New user while 6 slots held: [`JoinOutcome::Full`].
    /// - Otherwise push a fresh participant.
    pub fn join(
        &mut self,
        channel_id: Uuid,
        user: Uuid,
        session_id: Uuid,
        conn_id: u64,
    ) -> JoinOutcome {
        self.expire_grace_for(channel_id, tokio::time::Instant::now());
        let room = self.rooms.entry(channel_id).or_default();
        if let Some(pos) = room.position(user) {
            let p = &mut room.participants[pos];
            let transferred = p.conn_id != conn_id || p.session_id != session_id || p.disconnected_at.is_some();
            p.session_id = session_id;
            p.conn_id = conn_id;
            p.disconnected_at = None;
            return JoinOutcome::Joined { transferred };
        }
        if room.participants.len() >= MAX_PARTICIPANTS {
            return JoinOutcome::Full;
        }
        room.participants.push(Participant::new(user, session_id, conn_id));
        JoinOutcome::Joined { transferred: false }
    }

    /// Voluntary leave: remove immediately (no grace — client asked).
    /// Returns true if the user was present.
    pub fn leave(&mut self, channel_id: Uuid, user: Uuid) -> bool {
        self.remove(channel_id, user)
    }

    /// Immediate removal on revocation (4401/kick/ban/leave/delete): no grace.
    /// Unknown users/channels are a no-op returning false.
    pub fn remove_immediate(&mut self, channel_id: Uuid, user: Uuid) -> bool {
        self.remove(channel_id, user)
    }

    /// Remove a user from every room immediately (session close / user revoke).
    /// Returns channel ids whose roster changed.
    pub fn remove_user_everywhere(&mut self, user: Uuid) -> Vec<Uuid> {
        let mut changed = Vec::new();
        for (ch, room) in self.rooms.iter_mut() {
            if let Some(pos) = room.position(user) {
                room.participants.remove(pos);
                room.speaking_at.remove(&user);
                changed.push(*ch);
            }
        }
        self.rooms.retain(|_, r| !r.participants.is_empty());
        changed
    }

    /// Remove a user from every room except `keep` (transfer on re-join).
    /// Returns channel ids whose roster changed.
    pub fn remove_user_everywhere_except(&mut self, user: Uuid, keep: Uuid) -> Vec<Uuid> {
        let mut changed = Vec::new();
        for (ch, room) in self.rooms.iter_mut() {
            if *ch == keep {
                continue;
            }
            if let Some(pos) = room.position(user) {
                room.participants.remove(pos);
                room.speaking_at.remove(&user);
                changed.push(*ch);
            }
        }
        self.rooms.retain(|_, r| !r.participants.is_empty());
        changed
    }

    /// All sessions of a user currently holding voice slots (for 4401 paths,
    /// where the hub must also cancel attachment streams of those sessions).
    pub fn sessions_of(&self, user: Uuid) -> Vec<Uuid> {
        let mut out = Vec::new();
        for room in self.rooms.values() {
            if let Some(pos) = room.position(user) {
                let sid = room.participants[pos].session_id;
                if !out.contains(&sid) {
                    out.push(sid);
                }
            }
        }
        out
    }

    fn remove(&mut self, channel_id: Uuid, user: Uuid) -> bool {
        let Some(room) = self.rooms.get_mut(&channel_id) else {
            return false;
        };
        let Some(pos) = room.position(user) else {
            return false;
        };
        room.participants.remove(pos);
        room.speaking_at.remove(&user);
        if room.participants.is_empty() {
            self.rooms.remove(&channel_id);
        }
        true
    }

    /// Network drop for one connection: mark its participant disconnected.
    /// Only the owning connection can trigger it — a stale socket closing
    /// after a transfer must not disconnect the new owner.
    pub fn disconnect_conn(&mut self, channel_id: Uuid, user: Uuid, conn_id: u64, now: tokio::time::Instant) -> bool {
        let Some(room) = self.rooms.get_mut(&channel_id) else {
            return false;
        };
        let Some(pos) = room.position(user) else {
            return false;
        };
        let p = &mut room.participants[pos];
        if p.conn_id != conn_id || p.disconnected_at.is_some() {
            return false;
        }
        p.disconnected_at = Some(now);
        p.speaking = false;
        true
    }

    /// Drop every room membership held by a closing connection as a network
    /// drop (grace). Returns channels marked disconnected.
    pub fn disconnect_conn_everywhere(&mut self, user: Uuid, conn_id: u64, now: tokio::time::Instant) -> Vec<Uuid> {
        let mut changed = Vec::new();
        for (ch, room) in self.rooms.iter_mut() {
            if let Some(pos) = room.position(user) {
                let p = &mut room.participants[pos];
                if p.conn_id == conn_id && p.disconnected_at.is_none() {
                    p.disconnected_at = Some(now);
                    p.speaking = false;
                    changed.push(*ch);
                }
            }
        }
        changed
    }

    /// Update mute/deafen for a participant. Returns the new roster entry.
    pub fn set_state(&mut self, channel_id: Uuid, user: Uuid, muted: bool, deafened: bool) -> Option<RosterEntry> {
        let room = self.rooms.get_mut(&channel_id)?;
        let pos = room.position(user)?;
        let p = &mut room.participants[pos];
        p.muted = muted;
        p.deafened = deafened;
        if muted || deafened {
            p.speaking = false;
        }
        Some(p.roster_entry())
    }

    /// Speaking update with server-side throttle (≤4/s per user).
    /// Returns true if accepted (state changed to a broadcastable value).
    pub fn set_speaking(&mut self, channel_id: Uuid, user: Uuid, speaking: bool, now: tokio::time::Instant) -> bool {
        let Some(room) = self.rooms.get_mut(&channel_id) else {
            return false;
        };
        let Some(pos) = room.position(user) else {
            return false;
        };
        if let Some(last) = room.speaking_at.get(&user) {
            if now.duration_since(*last) < SPEAKING_MIN_INTERVAL {
                return false;
            }
        }
        room.speaking_at.insert(user, now);
        let p = &mut room.participants[pos];
        let effective = speaking && p.is_connected() && !p.muted && !p.deafened;
        if p.speaking == effective {
            return false;
        }
        p.speaking = effective;
        true
    }

    /// Expire grace slots older than [`GRACE`] as of `now`.
    /// Returns roster snapshots for channels that lost a participant.
    pub fn expire_grace(&mut self, now: tokio::time::Instant) -> Vec<(Uuid, Vec<RosterEntry>)> {
        let mut changed = Vec::new();
        for (ch, room) in self.rooms.iter_mut() {
            let before = room.participants.len();
            room.participants.retain(|p| match p.disconnected_at {
                Some(at) => now.duration_since(at) < GRACE,
                None => true,
            });
            if room.participants.len() != before {
                let gone: Vec<Uuid> = Vec::new();
                let _ = gone;
                changed.push((*ch, room.roster()));
            }
        }
        self.rooms.retain(|_, r| !r.participants.is_empty());
        changed
    }

    fn expire_grace_for(&mut self, channel_id: Uuid, now: tokio::time::Instant) {
        let Some(room) = self.rooms.get_mut(&channel_id) else {
            return;
        };
        room.participants.retain(|p| match p.disconnected_at {
            Some(at) => now.duration_since(at) < GRACE,
            None => true,
        });
        if room.participants.is_empty() {
            self.rooms.remove(&channel_id);
        }
    }
}

/// Pure capacity decision (unit-testable without rooms/DB).
pub fn join_decision(existing_users: &[Uuid], candidate: Uuid) -> JoinOutcome {
    if existing_users.contains(&candidate) {
        JoinOutcome::Joined { transferred: true }
    } else if existing_users.len() >= MAX_PARTICIPANTS {
        JoinOutcome::Full
    } else {
        JoinOutcome::Joined { transferred: false }
    }
}

/// Pure authorization core for `can_join_voice` (plan 4.9): the channel must
/// be a voice channel and the actor must be a member of its server.
/// DB lookup itself lives in `crate::voice::can_join_voice`.
pub fn can_join_voice_pure(is_member: bool, channel_is_voice: bool) -> bool {
    is_member && channel_is_voice
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u() -> Uuid { Uuid::new_v4() }

    #[test]
    fn capacity_six_seventh_is_full() {
        let users: Vec<Uuid> = (0..6).map(|_| u()).collect();
        let seventh = u();
        assert_eq!(join_decision(&users, seventh), JoinOutcome::Full);
        // Existing member always rejoins (transfer), never counts as 7th.
        assert!(matches!(join_decision(&users, users[0]), JoinOutcome::Joined { .. }));
        let five: Vec<Uuid> = users[..5].to_vec();
        assert_eq!(join_decision(&five, seventh), JoinOutcome::Joined { transferred: false });
    }

    #[test]
    fn can_join_voice_pure_requires_member_and_voice_kind() {
        assert!(can_join_voice_pure(true, true));
        assert!(!can_join_voice_pure(true, false));
        assert!(!can_join_voice_pure(false, true));
        assert!(!can_join_voice_pure(false, false));
    }

    #[test]
    fn join_transfer_keeps_single_slot_and_state() {
        let mut rooms = VoiceRooms::new();
        let ch = u();
        let user = u();
        let s1 = u();
        let s2 = u();
        assert_eq!(rooms.join(ch, user, s1, 1), JoinOutcome::Joined { transferred: false });
        rooms.set_state(ch, user, true, false);
        // second tab joins: same slot transferred, mute preserved.
        assert_eq!(rooms.join(ch, user, s2, 2), JoinOutcome::Joined { transferred: true });
        assert_eq!(rooms.participant_count(ch), 1);
        let r = rooms.roster(ch);
        assert_eq!(r.len(), 1);
        assert!(r[0].muted);
    }

    #[tokio::test]
    async fn grace_holds_slot_then_expires() {
        tokio::time::pause();
        let mut rooms = VoiceRooms::new();
        let ch = u();
        let user = u();
        rooms.join(ch, user, u(), 7);
        let now = tokio::time::Instant::now();
        assert!(rooms.disconnect_conn(ch, user, 7, now));
        // inside grace: still listed, speaking forced off
        let changed = rooms.expire_grace(now + Duration::from_secs(10));
        assert!(changed.is_empty());
        assert_eq!(rooms.participant_count(ch), 1);
        // reconnect inside grace restores without duplicate
        assert_eq!(rooms.join(ch, user, u(), 8), JoinOutcome::Joined { transferred: true });
        assert_eq!(rooms.participant_count(ch), 1);
        // drop again, advance past grace: slot released with roster broadcast
        let now2 = tokio::time::Instant::now();
        assert!(rooms.disconnect_conn(ch, user, 8, now2));
        let changed = rooms.expire_grace(now2 + GRACE + Duration::from_secs(1));
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].0, ch);
        assert!(changed[0].1.is_empty());
        assert_eq!(rooms.participant_count(ch), 0);
    }

    #[tokio::test]
    async fn immediate_removal_ignores_grace() {
        tokio::time::pause();
        let mut rooms = VoiceRooms::new();
        let ch = u();
        let user = u();
        rooms.join(ch, user, u(), 1);
        rooms.disconnect_conn(ch, user, 1, tokio::time::Instant::now());
        assert!(rooms.remove_immediate(ch, user));
        assert_eq!(rooms.participant_count(ch), 0);
        assert!(!rooms.remove_immediate(ch, user));
    }

    #[tokio::test]
    async fn stale_conn_cannot_disconnect_new_owner() {
        tokio::time::pause();
        let mut rooms = VoiceRooms::new();
        let ch = u();
        let user = u();
        rooms.join(ch, user, u(), 1);
        rooms.join(ch, user, u(), 2); // transfer to conn 2
        assert!(!rooms.disconnect_conn(ch, user, 1, tokio::time::Instant::now()));
        assert_eq!(rooms.participant_count(ch), 1);
        assert!(rooms.roster(ch)[0].user_id == user);
    }

    #[tokio::test]
    async fn speaking_throttle_and_mute_suppression() {
        tokio::time::pause();
        let mut rooms = VoiceRooms::new();
        let ch = u();
        let user = u();
        rooms.join(ch, user, u(), 1);
        let t0 = tokio::time::Instant::now();
        assert!(rooms.set_speaking(ch, user, true, t0));
        // within 250 ms: dropped silently
        assert!(!rooms.set_speaking(ch, user, false, t0 + Duration::from_millis(100)));
        // after interval: accepted
        assert!(rooms.set_speaking(ch, user, false, t0 + Duration::from_millis(300)));
        // muted participant never reports speaking
        rooms.set_state(ch, user, true, false);
        assert!(!rooms.set_speaking(ch, user, true, t0 + Duration::from_secs(1)));
    }
}
