//! invites — one active per server, fragment-link flow (plan 4.12).
//! Token travels ONLY in POST body (preview/join). DB stores sha256 only.

use crate::auth::extractor::AuthUser;
use crate::auth::session::{generate_token, hash_token};
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct TokenReq { pub token: String }

#[derive(Debug, Serialize)]
pub struct InviteCreated { pub token: String }

#[derive(Debug, Serialize)]
pub struct InvitePreview { pub server_id: Uuid, pub server_name: String }

pub async fn create_invite(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
) -> AppResult<Json<InviteCreated>> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::ManageInvites, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    // Rate limit: preview bucket is for preview; creation uses generic user bucket.
    if !state.limiter.allow_user_bucket(user.user_id, "invite_create", 10, Duration::from_secs(60)) {
        return Err(AppError::TooManyRequests);
    }
    let token = generate_token();
    let th = hash_token(&token);
    let mut tx = state.pool.begin().await?;
    // Regenerate: revoke previous active invite(s).
    sqlx::query("UPDATE invites SET revoked_at = now() WHERE server_id = $1 AND revoked_at IS NULL")
        .bind(server_id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO invites(server_id, token_hash, created_by) VALUES ($1,$2,$3)")
        .bind(server_id).bind(&th).bind(user.user_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "invite.regenerate", "server", &server_id.to_string()).await?;
    tx.commit().await?;
    Ok(Json(InviteCreated { token }))
}

async fn lookup_invite(state: &AppState, token: &str) -> AppResult<(Uuid, String, Option<chrono::DateTime<chrono::Utc>>)> {
    let th = hash_token(token.trim());
    let row: Option<(Uuid, String, Option<chrono::DateTime<chrono::Utc>>)> = sqlx::query_as(
        "SELECT i.server_id, s.name, i.revoked_at FROM invites i \
         JOIN servers s ON s.id = i.server_id WHERE i.token_hash = $1",
    ).bind(&th).fetch_optional(&state.pool).await?;
    row.ok_or(AppError::Validation("invite_invalid"))
}

pub async fn preview_invite(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<TokenReq>,
) -> AppResult<Json<InvitePreview>> {
    if !state.limiter.allow_user_bucket(user.user_id, "invite_preview", 30, Duration::from_secs(60)) {
        return Err(AppError::TooManyRequests);
    }
    let (server_id, name, revoked) = lookup_invite(&state, &req.token).await?;
    if revoked.is_some() {
        return Err(AppError::Validation("invite_revoked"));
    }
    Ok(Json(InvitePreview { server_id, server_name: name }))
}

pub async fn join_invite(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<TokenReq>,
) -> AppResult<StatusCode> {
    let (server_id, _name, revoked) = lookup_invite(&state, &req.token).await?;
    if revoked.is_some() {
        return Err(AppError::Validation("invite_revoked"));
    }
    // Banned users cannot rejoin (403). Already-member is idempotent 201.
    let banned: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM server_bans WHERE server_id = $1 AND user_id = $2)",
    ).bind(server_id).bind(user.user_id).fetch_optional(&state.pool).await?;
    if banned.is_some() {
        return Err(AppError::Forbidden);
    }
    sqlx::query(
        "INSERT INTO server_members(server_id, user_id, role) VALUES ($1,$2,'member') \
         ON CONFLICT (server_id, user_id) DO NOTHING",
    ).bind(server_id).bind(user.user_id).execute(&state.pool).await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::CREATED)
}
