//! channels — list/create/rename/delete (S3). Admin-only mutations; members read.

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct CreateChannelReq { pub name: String, pub kind: String }

#[derive(Debug, Deserialize)]
pub struct RenameChannelReq { pub name: String }

async fn channel_dto(state: &AppState, user_id: Uuid, row: (Uuid, Uuid, String, String, i32)) -> AppResult<ChannelDto> {
    let (id, server_id, kind, name, position) = row;
    let (unread, mentions): (i64, i64) = sqlx::query_as(
        "SELECT \
         (SELECT count(*) FROM messages m WHERE m.channel_id = $1 AND m.created_at > COALESCE((SELECT last_read_at FROM read_states WHERE user_id=$2 AND channel_id=$1), '-infinity'::timestamptz)), \
         (SELECT count(*) FROM mentions mn JOIN messages m ON m.id=mn.message_id WHERE m.channel_id=$1 AND mn.user_id=$2 AND m.created_at > COALESCE((SELECT last_read_at FROM read_states WHERE user_id=$2 AND channel_id=$1), '-infinity'::timestamptz))",
    ).bind(id).bind(user_id).fetch_one(&state.pool).await
        .map(|(u, m): (i64, i64)| (u, m)).unwrap_or((0, 0));
    Ok(ChannelDto { id, server_id, kind, name, position, unread, mentions })
}

pub async fn list_channels(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
) -> AppResult<Json<Vec<ChannelDto>>> {
    let _ = require_member(&state.pool, &user, server_id).await?;
    let rows: Vec<(Uuid, Uuid, String, String, i32)> = sqlx::query_as(
        "SELECT id, server_id, kind, name, position FROM channels WHERE server_id = $1 ORDER BY position ASC, created_at ASC",
    ).bind(server_id).fetch_all(&state.pool).await?;
    let mut out = Vec::new();
    for r in rows { out.push(channel_dto(&state, user.user_id, r).await?); }
    Ok(Json(out))
}

pub async fn create_channel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
    Json(req): Json<CreateChannelReq>,
) -> AppResult<(StatusCode, Json<ChannelDto>)> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::ManageChannels, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 100 { return Err(AppError::Validation("name_invalid")); }
    if req.kind != "text" && req.kind != "voice" { return Err(AppError::Validation("kind_invalid")); }
    let pos: (i64,) = sqlx::query_as("SELECT count(*) FROM channels WHERE server_id = $1")
        .bind(server_id).fetch_one(&state.pool).await?;
    let row: (Uuid, Uuid, String, String, i32) = sqlx::query_as(
        "INSERT INTO channels(server_id, kind, name, position) VALUES ($1,$2,$3,$4) \
         RETURNING id, server_id, kind, name, position",
    ).bind(server_id).bind(&req.kind).bind(name).bind((pos.0 as i32) + 1)
        .fetch_one(&state.pool).await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::ChannelChanged { server_id }).await;
    let dto = channel_dto(&state, user.user_id, row).await?;
    Ok((StatusCode::CREATED, Json(dto)))
}

async fn channel_server(pool: &sqlx::PgPool, channel_id: Uuid) -> AppResult<Uuid> {
    let row: Option<(Uuid,)> = sqlx::query_as("SELECT server_id FROM channels WHERE id = $1")
        .bind(channel_id).fetch_optional(pool).await?;
    row.map(|r| r.0).ok_or(AppError::NotFound)
}

pub async fn rename_channel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(channel_id): Path<Uuid>,
    Json(req): Json<RenameChannelReq>,
) -> AppResult<StatusCode> {
    let server_id = channel_server(&state.pool, channel_id).await?;
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::ManageChannels, &scope_channel(server_id, channel_id)) {
        return Err(AppError::Forbidden);
    }
    let name = req.name.trim();
    if name.is_empty() || name.chars().count() > 100 { return Err(AppError::Validation("name_invalid")); }
    sqlx::query("UPDATE channels SET name = $1 WHERE id = $2").bind(name).bind(channel_id)
        .execute(&state.pool).await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::ChannelChanged { server_id }).await;
    Ok(StatusCode::OK)
}

pub async fn delete_channel(
    State(state): State<AppState>,
    user: AuthUser,
    Path(channel_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let server_id = channel_server(&state.pool, channel_id).await?;
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::ManageChannels, &scope_channel(server_id, channel_id)) {
        return Err(AppError::Forbidden);
    }
    // Cancel streams of this channel first (plan 4.9 channel.delete row).
    state.streams.cancel_channel(channel_id);
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM channels WHERE id = $1").bind(channel_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "channel.delete", "channel", &channel_id.to_string()).await?;
    tx.commit().await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::ChannelChanged { server_id }).await;
    // Notify former channel subscribers (topic may be gone; broadcast is best-effort superset).
    state.hub.broadcast(&format!("channel:{channel_id}"),
        crate::ws::protocol::ServerFrame::MembershipRevoked { server_id: Some(server_id), channel_id: Some(channel_id) }).await;
    Ok(StatusCode::NO_CONTENT)
}
