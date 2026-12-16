//! dm — threads list/create, participant guard, user search (S4, AC-19).

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::AppState;
use axum::{extract::{Path, Query, State}, http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Serialize)]
pub struct PublicUserDto {
    pub id: Uuid,
    pub nickname: String,
    pub avatar_url: Option<String>,
    pub presence: String,
}

#[derive(Debug, Serialize)]
pub struct DmThreadDto {
    pub id: Uuid,
    pub peer: PublicUserDto,
    pub unread: i64,
}

pub async fn require_dm_participant(pool: &sqlx::PgPool, user: &AuthUser, thread_id: Uuid) -> AppResult<Uuid> {
    let row: Option<(Uuid, Uuid)> = sqlx::query_as(
        "SELECT user_low, user_high FROM dm_threads WHERE id = $1",
    ).bind(thread_id).fetch_optional(pool).await?;
    let (lo, hi) = row.ok_or(AppError::NotFound)?;
    if user.user_id != lo && user.user_id != hi {
        return Err(AppError::NotFound);
    }
    Ok(if user.user_id == lo { hi } else { lo })
}

async fn peer_dto(state: &AppState, peer_id: Uuid) -> AppResult<PublicUserDto> {
    let row: Option<(String, Option<String>)> = sqlx::query_as(
        "SELECT nickname::text, avatar_key FROM users WHERE id = $1",
    ).bind(peer_id).fetch_optional(&state.pool).await?;
    let (nickname, avatar_key) = row.ok_or(AppError::NotFound)?;
    Ok(PublicUserDto {
        id: peer_id,
        nickname,
        avatar_url: avatar_key.as_ref().map(|_| format!("/api/users/{peer_id}/avatar")),
        presence: state.presence.presence(peer_id, std::time::Instant::now()).as_str().to_string(),
    })
}

async fn thread_dto(state: &AppState, user_id: Uuid, thread_id: Uuid, peer_id: Uuid) -> AppResult<DmThreadDto> {
    let peer = peer_dto(state, peer_id).await?;
    let unread: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM messages m \
         LEFT JOIN read_states rs ON rs.user_id = $1 AND rs.dm_thread_id = $2 \
         WHERE m.dm_thread_id = $2 AND m.created_at > COALESCE(rs.last_read_at, '-infinity'::timestamptz)",
    ).bind(user_id).bind(thread_id).fetch_one(&state.pool).await.unwrap_or(0);
    Ok(DmThreadDto { id: thread_id, peer, unread })
}

pub async fn list_dms(
    State(state): State<AppState>,
    user: AuthUser,
) -> AppResult<Json<Vec<DmThreadDto>>> {
    let rows: Vec<(Uuid, Uuid, Uuid)> = sqlx::query_as(
        "SELECT id, user_low, user_high FROM dm_threads WHERE user_low = $1 OR user_high = $1 ORDER BY created_at DESC LIMIT 100",
    ).bind(user.user_id).fetch_all(&state.pool).await?;
    let mut out = Vec::new();
    for (id, lo, hi) in rows {
        let peer_id = if lo == user.user_id { hi } else { lo };
        out.push(thread_dto(&state, user.user_id, id, peer_id).await?);
    }
    Ok(Json(out))
}

#[derive(Debug, Deserialize)]
pub struct CreateDmReq { #[serde(rename = "userId")] pub user_id: Uuid }

pub async fn create_dm(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<CreateDmReq>,
) -> AppResult<(StatusCode, Json<DmThreadDto>)> {
    if req.user_id == user.user_id {
        return Err(AppError::Validation("cannot_dm_self"));
    }
    // peer must exist
    let exists: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM users WHERE id = $1)")
        .bind(req.user_id).fetch_optional(&state.pool).await?;
    if exists.is_none() { return Err(AppError::NotFound) }
    let (lo, hi) = if user.user_id < req.user_id { (user.user_id, req.user_id) } else { (req.user_id, user.user_id) };
    let row: (Uuid,) = sqlx::query_as(
        "INSERT INTO dm_threads(user_low, user_high) VALUES ($1,$2) \
         ON CONFLICT (user_low, user_high) DO NOTHING RETURNING id",
    ).bind(lo).bind(hi).fetch_optional(&state.pool).await?
        .or_else(|| {
            // conflict path: fetch existing (sync fallback via blocking not needed; do second query below)
            None
        }).map(|r| r).unwrap_or_else(|| (Uuid::nil(),));
    let thread_id = if row.0 == Uuid::nil() {
        let existing: (Uuid,) = sqlx::query_as(
            "SELECT id FROM dm_threads WHERE user_low = $1 AND user_high = $2",
        ).bind(lo).bind(hi).fetch_one(&state.pool).await?;
        existing.0
    } else { row.0 };
    let dto = thread_dto(&state, user.user_id, thread_id, req.user_id).await?;
    // Notify peer about new thread (dm.created on User topic).
    state.hub.send_to_user(req.user_id, crate::ws::protocol::ServerFrame::DmCreated { dm_id: thread_id }).await;
    Ok((StatusCode::CREATED, Json(dto)))
}

pub async fn search_users(
    State(state): State<AppState>,
    _user: AuthUser,
    Query(q): Query<std::collections::HashMap<String, String>>,
) -> AppResult<Json<Vec<PublicUserDto>>> {
    let needle = q.get("q").cloned().unwrap_or_default();
    if needle.trim().len() < 2 { return Ok(Json(Vec::new())); }
    let rows: Vec<(Uuid, String, Option<String>)> = sqlx::query_as(
        "SELECT id, nickname::text, avatar_key FROM users \
         WHERE nickname ILIKE $1 ORDER BY nickname ASC LIMIT 20",
    ).bind(format!("%{}%", needle.trim())).fetch_all(&state.pool).await?;
    let now = std::time::Instant::now();
    let out = rows.into_iter().map(|(id, nickname, ak)| PublicUserDto {
        id, nickname,
        avatar_url: ak.as_ref().map(|_| format!("/api/users/{id}/avatar")),
        presence: state.presence.presence(id, now).as_str().to_string(),
    }).collect();
    Ok(Json(out))
}

// kept for route signature compatibility (thread param unused beyond guard above)
pub async fn _thread_id_path(Path(id): Path<Uuid>) -> Uuid { id }
