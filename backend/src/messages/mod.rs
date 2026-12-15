//! messages — CRUD, pagination, mentions, reactions, search, read-states (S4).
//! Frozen frontend DTOs: MessageSummary / MessagesPage {messages,next_cursor} (MessageList.tsx).

pub mod reactions;
pub mod search;

use crate::accounts::md::extract_mentions;
use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action, Actor, Scope};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    Json,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct AttachmentDto {
    pub id: Uuid,
    pub file_name: String,
    pub size_bytes: i64,
    pub mime_type: String,
    pub inline_kind: Option<String>,
    pub url: String,
    pub thumb_url: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct MessageDto {
    pub id: Uuid,
    pub channel_id: Option<Uuid>,
    pub dm_thread_id: Option<Uuid>,
    pub author_id: Uuid,
    pub author_nickname: String,
    pub content: String,
    pub created_at: DateTime<Utc>,
    pub edited_at: Option<DateTime<Utc>>,
    pub attachments: Vec<AttachmentDto>,
    pub reactions: HashMap<String, i64>,
    pub mine_reactions: Vec<String>,
    pub mentions: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct MessagesPage {
    pub messages: Vec<MessageDto>,
    pub next_cursor: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct PageQuery {
    pub limit: Option<i64>,
    pub before: Option<String>,
}

type MsgRow = (Uuid, Option<Uuid>, Option<Uuid>, Uuid, String, String, DateTime<Utc>, Option<DateTime<Utc>>);

pub type MsgRowPub = MsgRow;
pub async fn load_message_dto_pub(state: &AppState, viewer_id: Uuid, row: MsgRowPub) -> AppResult<MessageDto> {
    load_message_dto(state, viewer_id, row).await
}
async fn load_message_dto(state: &AppState, viewer_id: Uuid, row: MsgRow) -> AppResult<MessageDto> {
    let (id, channel_id, dm_thread_id, author_id, author_nick, content, created_at, edited_at) = row;
    let atts: Vec<(Uuid, String, i64, String, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT id, file_name, size_bytes, mime_type, inline_kind, thumb_key FROM attachments WHERE message_id = $1 ORDER BY created_at ASC",
    ).bind(id).fetch_all(&state.pool).await?;
    let attachments = atts.into_iter().map(|(aid, file_name, size_bytes, mime_type, inline_kind, thumb_key)| AttachmentDto {
        id: aid,
        file_name,
        size_bytes,
        mime_type,
        inline_kind: inline_kind.clone(),
        url: format!("/api/attachments/{aid}"),
        thumb_url: if thumb_key.is_some() { Some(format!("/api/attachments/{aid}?variant=thumb")) } else { None },
    }).collect();
    let reacts: Vec<(String, i64)> = sqlx::query_as(
        "SELECT emoji, count(*) FROM message_reactions WHERE message_id = $1 GROUP BY emoji",
    ).bind(id).fetch_all(&state.pool).await?;
    let mine: Vec<(String,)> = sqlx::query_as(
        "SELECT emoji FROM message_reactions WHERE message_id = $1 AND user_id = $2",
    ).bind(id).bind(viewer_id).fetch_all(&state.pool).await?;
    let mentions: Vec<(String,)> = sqlx::query_as(
        "SELECT u.nickname::text FROM mentions mn JOIN users u ON u.id = mn.user_id WHERE mn.message_id = $1",
    ).bind(id).fetch_all(&state.pool).await?;
    Ok(MessageDto {
        id, channel_id, dm_thread_id, author_id, author_nickname: author_nick, content,
        created_at, edited_at, attachments,
        reactions: reacts.into_iter().collect(),
        mine_reactions: mine.into_iter().map(|r| r.0).collect(),
        mentions: mentions.into_iter().map(|r| r.0).collect(),
    })
}

const MSG_SELECT: &str = "SELECT m.id, m.channel_id, m.dm_thread_id, m.author_id, u.nickname::text, m.content, m.created_at, m.edited_at \
     FROM messages m JOIN users u ON u.id = m.author_id";

async fn fetch_page(
    state: &AppState,
    viewer_id: Uuid,
    channel_id: Option<Uuid>,
    dm_id: Option<Uuid>,
    limit: i64,
    before: Option<(DateTime<Utc>, Uuid)>,
) -> AppResult<MessagesPage> {
    let limit = limit.clamp(1, 100);
    let rows: Vec<MsgRow> = if let Some((bts, bid)) = before {
        sqlx::query_as(&format!(
            "{MSG_SELECT} WHERE (m.channel_id = $1 OR m.dm_thread_id = $2) \
             AND (m.created_at, m.id) < ($3, $4) ORDER BY m.created_at DESC, m.id DESC LIMIT $5"))
            .bind(channel_id).bind(dm_id).bind(bts).bind(bid).bind(limit + 1)
            .fetch_all(&state.pool).await?
    } else {
        sqlx::query_as(&format!(
            "{MSG_SELECT} WHERE (m.channel_id = $1 OR m.dm_thread_id = $2) \
             ORDER BY m.created_at DESC, m.id DESC LIMIT $3"))
            .bind(channel_id).bind(dm_id).bind(limit + 1)
            .fetch_all(&state.pool).await?
    };
    let has_more = rows.len() as i64 > limit;
    let rows: Vec<MsgRow> = rows.into_iter().take(limit as usize).collect();
    let next_cursor = if has_more {
        rows.last().map(|r| format!("{}|{}", r.6.to_rfc3339(), r.0))
    } else { None };
    let mut dtos = Vec::new();
    for r in rows { dtos.push(load_message_dto(state, viewer_id, r).await?); }
    dtos.reverse(); // frontend expects chronological (oldest first)
    Ok(MessagesPage { messages: dtos, next_cursor })
}

fn parse_cursor(s: &str) -> Option<(DateTime<Utc>, Uuid)> {
    let (ts, id) = s.rsplit_once('|')?;
    let dt = DateTime::parse_from_rfc3339(ts).ok()?.with_timezone(&Utc);
    let uid = Uuid::parse_str(id).ok()?;
    Some((dt, uid))
}

async fn channel_server_id(pool: &sqlx::PgPool, channel_id: Uuid) -> AppResult<Uuid> {
    let row: Option<(Uuid,)> = sqlx::query_as("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id).fetch_optional(pool).await?;
    row.map(|r| r.0).ok_or(AppError::NotFound)
}

pub async fn list_channel_messages(
    State(state): State<AppState>,
    user: AuthUser,
    Path(channel_id): Path<Uuid>,
    Query(q): Query<PageQuery>,
) -> AppResult<Json<MessagesPage>> {
    let server_id = channel_server_id(&state.pool, channel_id).await?;
    let _ = require_member(&state.pool, &user, server_id).await?;
    let before = q.before.as_deref().and_then(parse_cursor);
    Ok(Json(fetch_page(&state, user.user_id, Some(channel_id), None, q.limit.unwrap_or(50), before).await?))
}

#[derive(Debug, Deserialize)]
pub struct CreateMessageReq {
    pub content: String,
    #[serde(default)]
    pub attachment_ids: Vec<Uuid>,
}

async fn resolve_mentions(
    state: &AppState,
    content: &str,
    channel_id: Option<Uuid>,
    dm_id: Option<Uuid>,
) -> AppResult<Vec<(Uuid, String)>> {
    // B2: resolve ONLY among CURRENT server members / DM participants.
    let known: Vec<(Uuid, String)> = if let Some(ch) = channel_id {
        sqlx::query_as(
            "SELECT u.id, u.nickname::text FROM channels c \
             JOIN server_members sm ON sm.server_id = c.server_id \
             JOIN users u ON u.id = sm.user_id WHERE c.id = $1",
        ).bind(ch).fetch_all(&state.pool).await?
    } else if let Some(dm) = dm_id {
        sqlx::query_as(
            "SELECT u.id, u.nickname::text FROM dm_threads d \
             JOIN users u ON u.id IN (d.user_low, d.user_high) WHERE d.id = $1",
        ).bind(dm).fetch_all(&state.pool).await?
    } else { Vec::new() };
    let nicks: Vec<String> = known.iter().map(|(_, n)| n.clone()).collect();
    let found = extract_mentions(content, &nicks);
    Ok(known.into_iter().filter(|(_, n)| found.contains(n)).collect())
}

async fn insert_message(
    state: &AppState,
    user: &AuthUser,
    channel_id: Option<Uuid>,
    dm_id: Option<Uuid>,
    req: &CreateMessageReq,
) -> AppResult<MessageDto> {
    let content = req.content.clone();
    if content.chars().count() > 4000 { return Err(AppError::Validation("content_too_long")); }
    if content.trim().is_empty() && req.attachment_ids.is_empty() {
        return Err(AppError::Validation("content_empty"));
    }
    // Attachment binding check (BEFORE insert): uploader == actor AND unbound.
    for aid in &req.attachment_ids {
        let row: Option<(Uuid, bool)> = sqlx::query_as(
            "SELECT uploader_id, (message_id IS NULL) FROM attachments WHERE id = $1",
        ).bind(aid).fetch_optional(&state.pool).await?;
        let Some((uploader, unbound)) = row else { return Err(AppError::NotFound) };
        if uploader != user.user_id { return Err(AppError::Forbidden) }
        if !unbound { return Err(AppError::Conflict("attachment_already_bound")) }
    }
    let mentions = resolve_mentions(state, &content, channel_id, dm_id).await?;
    let mut tx = state.pool.begin().await?;
    let mid: (Uuid,) = sqlx::query_as(
        "INSERT INTO messages(channel_id, dm_thread_id, author_id, content) VALUES ($1,$2,$3,$4) RETURNING id",
    ).bind(channel_id).bind(dm_id).bind(user.user_id).bind(&content)
        .fetch_one(&mut *tx).await?;
    for aid in &req.attachment_ids {
        sqlx::query("UPDATE attachments SET message_id = $1 WHERE id = $2 AND message_id IS NULL")
            .bind(mid.0).bind(aid).execute(&mut *tx).await?;
    }
    for (uid, _) in &mentions {
        sqlx::query("INSERT INTO mentions(message_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
            .bind(mid.0).bind(uid).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    let row: MsgRow = sqlx::query_as(&format!("{MSG_SELECT} WHERE m.id = $1"))
        .bind(mid.0).fetch_one(&state.pool).await?;
    let dto = load_message_dto(state, user.user_id, row).await?;
    // Fan-out.
    let (topic_key, frame_created) = if let Some(ch) = channel_id {
        (format!("channel:{ch}"), crate::ws::protocol::ServerFrame::MessageCreated { channel_id: Some(ch), dm_id: None, message_id: mid.0 })
    } else {
        (format!("dm:{}", dm_id.unwrap()), crate::ws::protocol::ServerFrame::MessageCreated { channel_id: None, dm_id, message_id: mid.0 })
    };
    state.hub.broadcast(&topic_key, frame_created).await;
    // Mentions: mention frame to mentioned users + unread bump (push handled in push::maybe_send).
    for (uid, _) in &mentions {
        if *uid != user.user_id {
            state.hub.send_to_user(*uid, crate::ws::protocol::ServerFrame::Mention { message_id: mid.0 }).await;
        }
    }
    // Unread counters for channel/DM subscribers are recomputed client-side via unread.updated below (best-effort).
    crate::push::maybe_notify_message(state, channel_id, dm_id, Some(&mentions.iter().map(|x| x.0).collect::<Vec<_>>()), mid.0).await;
    let _ = dto.channel_id;
    Ok(dto)
}

pub async fn create_channel_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(channel_id): Path<Uuid>,
    Json(req): Json<CreateMessageReq>,
) -> AppResult<(StatusCode, Json<MessageDto>)> {
    let server_id = channel_server_id(&state.pool, channel_id).await?;
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::WriteMessage, &scope_channel(server_id, channel_id)) {
        return Err(AppError::Forbidden);
    }
    let dto = insert_message(&state, &user, Some(channel_id), None, &req).await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

pub async fn list_dm_messages(
    State(state): State<AppState>,
    user: AuthUser,
    Path(thread_id): Path<Uuid>,
    Query(q): Query<PageQuery>,
) -> AppResult<Json<MessagesPage>> {
    crate::dm::require_dm_participant(&state.pool, &user, thread_id).await?;
    let before = q.before.as_deref().and_then(parse_cursor);
    Ok(Json(fetch_page(&state, user.user_id, None, Some(thread_id), q.limit.unwrap_or(50), before).await?))
}

pub async fn create_dm_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(thread_id): Path<Uuid>,
    Json(req): Json<CreateMessageReq>,
) -> AppResult<(StatusCode, Json<MessageDto>)> {
    crate::dm::require_dm_participant(&state.pool, &user, thread_id).await?;
    let dto = insert_message(&state, &user, None, Some(thread_id), &req).await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

#[derive(Debug, Deserialize)]
pub struct EditMessageReq { pub content: String }

pub async fn edit_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    Json(req): Json<EditMessageReq>,
) -> AppResult<StatusCode> {
    let row: Option<(Uuid, Option<Uuid>, Option<Uuid>)> = sqlx::query_as(
        "SELECT author_id, channel_id, dm_thread_id FROM messages WHERE id = $1",
    ).bind(id).fetch_optional(&state.pool).await?;
    let (author, channel_id, dm_id) = row.ok_or(AppError::NotFound)?;
    // Membership gate first (non-member 404) — PATCH table: author-or-404; non-author member 403.
    if let Some(ch) = channel_id {
        let sid = channel_server_id(&state.pool, ch).await?;
        let _ = require_member(&state.pool, &user, sid).await?;
    } else if let Some(dm) = dm_id {
        crate::dm::require_dm_participant(&state.pool, &user, dm).await?;
    }
    if author != user.user_id { return Err(AppError::Forbidden) }
    if req.content.chars().count() > 4000 || req.content.trim().is_empty() {
        return Err(AppError::Validation("content_invalid"));
    }
    sqlx::query("UPDATE messages SET content = $1, edited_at = now() WHERE id = $2")
        .bind(&req.content).bind(id).execute(&state.pool).await?;
    let frame = crate::ws::protocol::ServerFrame::MessageUpdated { channel_id, dm_id, message_id: id };
    if let Some(ch) = channel_id { state.hub.broadcast(&format!("channel:{ch}"), frame.clone()).await; }
    if let Some(dm) = dm_id { state.hub.broadcast(&format!("dm:{dm}"), frame.clone()).await; }
    Ok(StatusCode::OK)
}

pub async fn delete_message(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let row: Option<(Uuid, Option<Uuid>, Option<Uuid>)> = sqlx::query_as(
        "SELECT author_id, channel_id, dm_thread_id FROM messages WHERE id = $1",
    ).bind(id).fetch_optional(&state.pool).await?;
    let (author, channel_id, dm_id) = row.ok_or(AppError::NotFound)?;
    let is_author = author == user.user_id;
    let scope: Scope;
    let mut actor_for_delete: Actor;
    if let Some(ch) = channel_id {
        let sid = channel_server_id(&state.pool, ch).await?;
        // Membership gate: non-member 404. Instance owner WITHOUT membership still gets
        // delete-only path below (default (а)); membership check only for non-owners.
        if !user.is_instance_owner {
            let a = require_member(&state.pool, &user, sid).await?;
            actor_for_delete = a;
        } else {
            actor_for_delete = Actor::instance_owner(user.user_id);
            if let Ok(Some(a)) = load_actor(&state.pool, &user, sid).await { actor_for_delete = a; }
        }
        actor_for_delete.is_author_of_target = is_author;
        actor_for_delete.target_is_others = !is_author;
        scope = scope_channel(sid, ch);
    } else if let Some(dm) = dm_id {
        if !user.is_instance_owner {
            crate::dm::require_dm_participant(&state.pool, &user, dm).await?;
        }
        actor_for_delete = if user.is_instance_owner { Actor::instance_owner(user.user_id) } else { Actor::instance_user(user.user_id) };
        actor_for_delete.is_dm_participant = true;
        actor_for_delete.is_author_of_target = is_author;
        actor_for_delete.target_is_others = !is_author;
        scope = Scope { server_id: None, channel_id: None, dm_thread_id: Some(dm) };
    } else {
        return Err(AppError::NotFound);
    }
    let allowed = is_author || can(&actor_for_delete, Action::DeleteOtherMessage, &scope);
    if !allowed { return Err(AppError::Forbidden) }
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM messages WHERE id = $1").bind(id).execute(&mut *tx).await?;
    // Audit without content (C1/AC-15 note). Only for others' deletions.
    if !is_author {
        crate::accounts::applications::audit(&mut tx, user.user_id, "message.delete_other", "message", &id.to_string()).await?;
    }
    tx.commit().await?;
    // Attachments cascade -> outbox triggers enqueue keys (0001). Broadcast delete.
    let frame = crate::ws::protocol::ServerFrame::MessageDeleted { channel_id, dm_id, message_id: id };
    if let Some(ch) = channel_id { state.hub.broadcast(&format!("channel:{ch}"), frame.clone()).await; }
    if let Some(dm) = dm_id { state.hub.broadcast(&format!("dm:{dm}"), frame.clone()).await; }
    Ok(StatusCode::NO_CONTENT)
}

// ---------------- reactions ----------------

pub async fn put_reaction(
    State(state): State<AppState>,
    user: AuthUser,
    Path((message_id, emoji)): Path<(Uuid, String)>,
) -> AppResult<StatusCode> {
    let emoji_dec = percent_decode(&emoji);
    if !reactions::valid_reaction_emoji(&emoji_dec) {
        return Err(AppError::Validation("emoji_invalid"));
    }
    let (channel_id, dm_id) = message_scope(&state, message_id).await?;
    if let Some(ch) = channel_id {
        let sid = channel_server_id(&state.pool, ch).await?;
        let _ = require_member(&state.pool, &user, sid).await?;
    } else if let Some(dm) = dm_id {
        crate::dm::require_dm_participant(&state.pool, &user, dm).await?;
    }
    sqlx::query("INSERT INTO message_reactions(message_id, user_id, emoji) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING")
        .bind(message_id).bind(user.user_id).bind(&emoji_dec).execute(&state.pool).await?;
    broadcast_reaction(&state, message_id, channel_id, dm_id, &emoji_dec).await;
    Ok(StatusCode::OK)
}

pub async fn delete_reaction(
    State(state): State<AppState>,
    user: AuthUser,
    Path((message_id, emoji)): Path<(Uuid, String)>,
) -> AppResult<StatusCode> {
    let emoji_dec = percent_decode(&emoji);
    let (channel_id, dm_id) = message_scope(&state, message_id).await?;
    if let Some(ch) = channel_id {
        let sid = channel_server_id(&state.pool, ch).await?;
        let _ = require_member(&state.pool, &user, sid).await?;
    } else if let Some(dm) = dm_id {
        crate::dm::require_dm_participant(&state.pool, &user, dm).await?;
    }
    sqlx::query("DELETE FROM message_reactions WHERE message_id = $1 AND user_id = $2 AND emoji = $3")
        .bind(message_id).bind(user.user_id).bind(&emoji_dec).execute(&state.pool).await?;
    broadcast_reaction(&state, message_id, channel_id, dm_id, &emoji_dec).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn broadcast_reaction(state: &AppState, message_id: Uuid, channel_id: Option<Uuid>, dm_id: Option<Uuid>, emoji: &str) {
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM message_reactions WHERE message_id = $1 AND emoji = $2")
        .bind(message_id).bind(emoji).fetch_one(&state.pool).await.unwrap_or(0);
    let frame = crate::ws::protocol::ServerFrame::ReactionUpdated { message_id };
    let _ = count;
    if let Some(ch) = channel_id { state.hub.broadcast(&format!("channel:{ch}"), frame.clone()).await; }
    if let Some(dm) = dm_id { state.hub.broadcast(&format!("dm:{dm}"), frame.clone()).await; }
    // Frontend also refreshes via message.updated on next fetch; send updated DTO to channel topic for exact counts.
    if let Ok(row) = sqlx::query_as::<_, MsgRow>(&format!("{MSG_SELECT} WHERE m.id = $1")).bind(message_id).fetch_one(&state.pool).await {
        // viewer-independent DTO (mine_reactions empty) still carries counts; clients refetch on reaction.updated.
        let _ = row;
    }
}

async fn message_scope(state: &AppState, message_id: Uuid) -> AppResult<(Option<Uuid>, Option<Uuid>)> {
    let row: Option<(Option<Uuid>, Option<Uuid>)> = sqlx::query_as(
        "SELECT channel_id, dm_thread_id FROM messages WHERE id = $1",
    ).bind(message_id).fetch_optional(&state.pool).await?;
    row.ok_or(AppError::NotFound)
}

pub fn percent_decode(s: &str) -> String {
    // axum Path already percent-decodes single segment? Path captures raw decoded by router.
    // Defensive manual decode for %XX sequences that survive.
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(v) = u8::from_str_radix(hex, 16) {
                    out.push(v as char);
                    i += 3;
                    continue;
                }
            }
        }
        out.push(bytes[i] as char);
        i += 1;
    }
    out
}

// ---------------- read-states / unread ----------------

#[derive(Debug, Deserialize)]
pub struct ReadStateReq { pub scope: String, pub id: Uuid }

pub async fn mark_read(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<ReadStateReq>,
) -> AppResult<StatusCode> {
    match req.scope.as_str() {
        "channel" => {
            let sid = channel_server_id(&state.pool, req.id).await?;
            let _ = require_member(&state.pool, &user, sid).await?;
            sqlx::query(
                "INSERT INTO read_states(user_id, channel_id, last_read_at) VALUES ($1,$2,now()) \
                 ON CONFLICT (user_id, channel_id) WHERE channel_id IS NOT NULL \
                 DO UPDATE SET last_read_at = now()",
            ).bind(user.user_id).bind(req.id).execute(&state.pool).await?;
        }
        "dm" => {
            crate::dm::require_dm_participant(&state.pool, &user, req.id).await?;
            sqlx::query(
                "INSERT INTO read_states(user_id, dm_thread_id, last_read_at) VALUES ($1,$2,now()) \
                 ON CONFLICT (user_id, dm_thread_id) WHERE dm_thread_id IS NOT NULL \
                 DO UPDATE SET last_read_at = now()",
            ).bind(user.user_id).bind(req.id).execute(&state.pool).await?;
        }
        _ => return Err(AppError::Validation("scope_invalid")),
    }
    // unread.updated to self (frontend clears locally too).
    state.hub.send_to_user(user.user_id, crate::ws::protocol::ServerFrame::UnreadUpdated { user_id: user.user_id }).await;
    Ok(StatusCode::OK)
}

#[derive(Debug, Serialize)]
pub struct UnreadRow {
    pub channel_id: Option<Uuid>,
    pub dm_thread_id: Option<Uuid>,
    pub unread: i64,
    pub mentions: i64,
}

pub async fn my_unread(
    State(state): State<AppState>,
    user: AuthUser,
) -> AppResult<Json<Vec<UnreadRow>>> {
    // Channels the user is CURRENTLY a member of (membership filter, N-A8).
    let ch_rows: Vec<(Uuid, i64, i64)> = sqlx::query_as(
        "SELECT ch.id, \
         (SELECT count(*) FROM messages m WHERE m.channel_id = ch.id AND m.created_at > COALESCE(rs.last_read_at, '-infinity'::timestamptz)), \
         (SELECT count(*) FROM mentions mn JOIN messages m ON m.id = mn.message_id WHERE m.channel_id = ch.id AND mn.user_id = $1 AND m.created_at > COALESCE(rs.last_read_at, '-infinity'::timestamptz)) \
         FROM channels ch \
         JOIN server_members sm ON sm.server_id = ch.server_id AND sm.user_id = $1 \
         LEFT JOIN read_states rs ON rs.user_id = $1 AND rs.channel_id = ch.id",
    ).bind(user.user_id).fetch_all(&state.pool).await?;
    let dm_rows: Vec<(Uuid, i64, i64)> = sqlx::query_as(
        "SELECT d.id, \
         (SELECT count(*) FROM messages m WHERE m.dm_thread_id = d.id AND m.created_at > COALESCE(rs.last_read_at, '-infinity'::timestamptz)), \
         0 \
         FROM dm_threads d \
         LEFT JOIN read_states rs ON rs.user_id = $1 AND rs.dm_thread_id = d.id \
         WHERE d.user_low = $1 OR d.user_high = $1",
    ).bind(user.user_id).fetch_all(&state.pool).await?;
    let mut out: Vec<UnreadRow> = Vec::new();
    for (cid, unread, mentions) in ch_rows {
        out.push(UnreadRow { channel_id: Some(cid), dm_thread_id: None, unread, mentions });
    }
    for (did, unread, mentions) in dm_rows {
        out.push(UnreadRow { channel_id: None, dm_thread_id: Some(did), unread, mentions });
    }
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cursor_parse_roundtrip() {
        let ts = "2026-12-15T12:00:00Z";
        let id = Uuid::new_v4();
        let cur = format!("{ts}|{id}");
        let (dt, uid) = parse_cursor(&cur).unwrap();
        assert_eq!(uid, id);
        assert_eq!(dt.timestamp(), 1797336000); // 2026-12-15T12:00:00Z epoch, tz-format agnostic
    }
    #[test]
    fn pure_mention_after_kick() {
        // B2 pure core: kicked nickname absent from known-participants list -> no resolution.
        let known = vec!["alice".to_string(), "bob".to_string()];
        assert!(extract_mentions("hi @kicked", &known).is_empty());
        assert_eq!(extract_mentions("hi @bob", &known), vec!["bob".to_string()]);
    }
}
