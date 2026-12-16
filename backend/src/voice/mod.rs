//! voice — S5 mesh voice: in-memory rooms + coturn ephemeral ICE credentials.
//! Rooms are process-local (never persisted); signaling rides the existing
//! chat WebSocket hub (`voice.*` frames, plan 4.9 / C1).

pub mod ice;
pub mod state;

use sqlx::PgPool;
use uuid::Uuid;

/// DB half of `can_join_voice`: channel exists, is a voice channel, and the
/// actor is a member of the channel's server. Pure half: [`state::can_join_voice_pure`].
pub async fn can_join_voice(pool: &PgPool, user_id: Uuid, channel_id: Uuid) -> bool {
    let is_member: Option<bool> = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM channels ch \
         JOIN server_members sm ON sm.server_id = ch.server_id \
         WHERE ch.id = $1 AND ch.kind = 'voice' AND sm.user_id = $2)",
    )
    .bind(channel_id)
    .bind(user_id)
    .fetch_optional(pool)
    .await
    .ok()
    .flatten();
    state::can_join_voice_pure(is_member.is_some(), true)
}

/// Channel kind lookup for room keying / delete cleanup.
pub async fn channel_server_id(pool: &PgPool, channel_id: Uuid) -> Option<Uuid> {
    sqlx::query_scalar::<_, Uuid>("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten()
}
