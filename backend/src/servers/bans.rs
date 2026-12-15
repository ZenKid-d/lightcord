//! bans — ban (revoke), list, unban (S3, N8).

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action, Role};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct BanReq { pub user_id: Uuid }

#[derive(Debug, Serialize)]
pub struct BanRow { pub user_id: Uuid, pub nickname: String }

pub async fn ban_member(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
    Json(req): Json<BanReq>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if req.user_id == user.user_id { return Err(AppError::Validation("cannot_ban_self")); }
    let target_role: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM server_members WHERE server_id = $1 AND user_id = $2",
    ).bind(server_id).bind(req.user_id).fetch_optional(&state.pool).await?;
    let owner_row: (Uuid,) = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id).fetch_one(&state.pool).await?;
    let mut a = actor.clone();
    a.target_is_server_owner = owner_row.0 == req.user_id;
    a.target_member_role = target_role.as_ref().map(|(r,)| if r == "admin" { Role::Admin } else { Role::Member });
    // Ban of a non-member is still recorded (prevents invite join) if actor is server owner/admin.
    let allowed = if a.target_is_server_owner { false }
        else if a.is_server_owner { true }
        else { can(&a, Action::BanMember, &scope_server(server_id)) || a.is_server_admin() && target_role.is_some() };
    if !allowed { return Err(AppError::Forbidden); }
    let mut tx = state.pool.begin().await?;
    sqlx::query("INSERT INTO server_bans(server_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING")
        .bind(server_id).bind(req.user_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(server_id).bind(req.user_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM read_states WHERE user_id = $1 AND channel_id IN (SELECT id FROM channels WHERE server_id = $2)")
        .bind(req.user_id).bind(server_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "member.ban", "server", &server_id.to_string()).await?;
    tx.commit().await?;
    state.hub.revoke_user(req.user_id, server_id).await;
    state.hub.send_to_user(req.user_id, crate::ws::protocol::ServerFrame::MembershipRevoked { server_id: Some(server_id), channel_id: None }).await;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::CREATED)
}

pub async fn list_bans(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
) -> AppResult<Json<Vec<BanRow>>> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !actor.is_server_admin() { return Err(AppError::Forbidden); }
    let rows: Vec<(Uuid, String)> = sqlx::query_as(
        "SELECT b.user_id, u.nickname::text FROM server_bans b JOIN users u ON u.id = b.user_id \
         WHERE b.server_id = $1 ORDER BY u.nickname ASC",
    ).bind(server_id).fetch_all(&state.pool).await?;
    Ok(Json(rows.into_iter().map(|(user_id, nickname)| BanRow { user_id, nickname }).collect()))
}

pub async fn unban_member(
    State(state): State<AppState>,
    user: AuthUser,
    Path((server_id, target_id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::Unban, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    sqlx::query("DELETE FROM server_bans WHERE server_id = $1 AND user_id = $2")
        .bind(server_id).bind(target_id).execute(&state.pool).await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::NO_CONTENT)
}
