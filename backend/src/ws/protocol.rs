//! ws::protocol — wire frames (frozen names, plan 4.9).
//! Client → server: sub / unsub / activity / client.visibility.
//! Server → client: presence.updated, message.created|updated|deleted (later stages),
//! reaction.updated, unread.updated, mention, dm.created, error{code}, resync,
//! membership.revoked, channel.changed, member.changed.

use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Topic {
    User { id: Uuid },
    Server { id: Uuid },
    Channel { id: Uuid },
    Dm { id: Uuid },
    Voice { channel_id: Uuid },
}

impl Topic {
    pub fn key(&self) -> String {
        match self {
            Self::User { id } => format!("user:{id}"),
            Self::Server { id } => format!("server:{id}"),
            Self::Channel { id } => format!("channel:{id}"),
            Self::Dm { id } => format!("dm:{id}"),
            Self::Voice { channel_id } => format!("voice:{channel_id}"),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ClientFrame {
    Sub { topic: Topic },
    Unsub { topic: Topic },
    Activity,
    // rename_all gives `client_visibility`; the frontend has always sent `client.visibility`,
    // so the alias keeps old clients working while the canonical name stays snake_case.
    #[serde(alias = "client.visibility")]
    ClientVisibility { visible: bool },
    // Voice frames (S5, frozen names). Frontend (types.ts) sends
    // `channelId` on join and omits it on leave/state/speaking/signal —
    // the hub binds those to the connection's current voice room.
    VoiceJoin { #[serde(alias = "channelId")] channel_id: Uuid },
    VoiceLeave { #[serde(default, alias = "channelId")] channel_id: Option<Uuid> },
    VoiceState {
        #[serde(default, alias = "channelId")]
        channel_id: Option<Uuid>,
        muted: bool,
        deafened: bool,
    },
    VoiceSpeaking {
        #[serde(default, alias = "channelId")]
        channel_id: Option<Uuid>,
        speaking: bool,
    },
    VoiceSignal {
        #[serde(default, alias = "channelId")]
        channel_id: Option<Uuid>,
        to: Uuid,
        data: serde_json::Value,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ServerFrame {
    PresenceUpdated { user_id: Uuid, status: String },
    Error { code: String },
    Resync,
    MembershipRevoked { server_id: Option<Uuid>, channel_id: Option<Uuid> },
    MemberChanged { server_id: Uuid },
    ChannelChanged { server_id: Uuid },
    MessageCreated { channel_id: Option<Uuid>, dm_id: Option<Uuid>, message_id: Uuid },
    MessageUpdated { channel_id: Option<Uuid>, dm_id: Option<Uuid>, message_id: Uuid },
    MessageDeleted { channel_id: Option<Uuid>, dm_id: Option<Uuid>, message_id: Uuid },
    ReactionUpdated { message_id: Uuid },
    UnreadUpdated { user_id: Uuid },
    Mention { message_id: Uuid },
    DmCreated { dm_id: Uuid },
    VoiceRoster { channel_id: Uuid, participants: Vec<VoiceParticipant> },
    VoiceState { channel_id: Uuid, user_id: Uuid, muted: bool, deafened: bool, speaking: bool },
    VoiceSignal { channel_id: Uuid, from: Uuid, data: serde_json::Value },
    VoiceFull { channel_id: Uuid },
}

/// One row of `voice.roster` (matches frontend types.ts participants shape).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VoiceParticipant {
    pub user_id: Uuid,
    pub muted: bool,
    pub deafened: bool,
    pub speaking: bool,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn frames_roundtrip() {
        let f = ClientFrame::Sub { topic: Topic::Channel { id: Uuid::new_v4() } };
        let s = serde_json::to_string(&f).unwrap();
        assert!(s.contains("\"type\":\"sub\""));
        let back: ClientFrame = serde_json::from_str(&s).unwrap();
        assert!(matches!(back, ClientFrame::Sub { .. }));
        let sf = ServerFrame::Error { code: "forbidden".into() };
        let s2 = serde_json::to_string(&sf).unwrap();
        assert!(s2.contains("\"code\":\"forbidden\""));
    }
    #[test]
    fn client_visibility_accepts_both_spellings() {
        for s in [r#"{"type":"client_visibility","visible":true}"#, r#"{"type":"client.visibility","visible":true}"#] {
            let f: ClientFrame = serde_json::from_str(s).unwrap();
            assert!(matches!(f, ClientFrame::ClientVisibility { visible: true }), "{s}");
        }
    }
}
