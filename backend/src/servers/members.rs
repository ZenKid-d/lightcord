//! members — list (roles+presence), change role, kick, leave (S3).

use crate::accounts::presence::PresenceTracker;
use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action, Role};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct RoleReq { pub role: String }

pub async fn list_members(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
) -> AppResult<Json<Vec<MemberDto>>> {
    let _ = require_member(&state.pool, &user, server_id).await?;
    let rows: Vec<(Uuid, String, Option<String>, bool, String)> = sqlx::query_as(
        "SELECT u.id, u.nickname::text, u.avatar_key, (u.avatar_key IS NOT NULL), sm.role \
         FROM server_members sm JOIN users u ON u.id = sm.user_id \
         WHERE sm.server_id = $1 ORDER BY sm.role ASC, u.nickname ASC",
    ).bind(server_id).fetch_all(&state.pool).await?;
    let now = std::time::Instant::now();
    let out = rows.into_iter().map(|(uid, nickname, _ak, has_avatar, role)| MemberDto {
        user_id: uid,
        nickname,
        avatar_url: avatar_url_for(uid, has_avatar),
        presence: presence_str(&state.presence, uid, now),
        role,
    }).collect();
    Ok(Json(out))
}

fn presence_str(tracker: &PresenceTracker, uid: Uuid, now: std::time::Instant) -> String {
    tracker.presence(uid, now).as_str().to_string()
}

pub async fn change_role(
    State(state): State<AppState>,
    user: AuthUser,
    Path((server_id, target_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<RoleReq>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if req.role != "admin" && req.role != "member" {
        return Err(AppError::Validation("role_invalid"));
    }
    let target_role: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM server_members WHERE server_id = $1 AND user_id = $2",
    ).bind(server_id).bind(target_id).fetch_optional(&state.pool).await?;
    let Some((trole,)) = target_role else { return Err(AppError::NotFound) };
    let owner_row: (Uuid,) = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id).fetch_one(&state.pool).await?;
    let mut a = actor.clone();
    a.target_is_server_owner = owner_row.0 == target_id;
    a.target_member_role = Some(if trole == "admin" { Role::Admin } else { Role::Member });
    if !can(&a, Action::ChangeRole, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    sqlx::query("UPDATE server_members SET role = $1 WHERE server_id = $2 AND user_id = $3")
        .bind(&req.role).bind(server_id).bind(target_id).execute(&state.pool).await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::OK)
}

pub async fn kick_member(
    State(state): State<AppState>,
    user: AuthUser,
    Path((server_id, target_id)): Path<(Uuid, Uuid)>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    // Self-kick via leave endpoint; kick others only.
    if target_id == user.user_id {
        return Err(AppError::Validation("use_leave"));
    }
    let target_role: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM server_members WHERE server_id = $1 AND user_id = $2",
    ).bind(server_id).bind(target_id).fetch_optional(&state.pool).await?;
    let Some((trole,)) = target_role else { return Err(AppError::NotFound) };
    let owner_row: (Uuid,) = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id).fetch_one(&state.pool).await?;
    let mut a = actor.clone();
    a.target_is_server_owner = owner_row.0 == target_id;
    a.target_member_role = Some(if trole == "admin" { Role::Admin } else { Role::Member });
    if !can(&a, Action::KickMember, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(server_id).bind(target_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM read_states WHERE user_id = $1 AND channel_id IN (SELECT id FROM channels WHERE server_id = $2)")
        .bind(target_id).bind(server_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "member.kick", "server", &server_id.to_string()).await?;
    tx.commit().await?;
    state.hub.revoke_user(target_id, server_id).await;
    state.hub.send_to_user(target_id, crate::ws::protocol::ServerFrame::MembershipRevoked { server_id: Some(server_id), channel_id: None }).await;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::NO_CONTENT)
}

pub async fn leave_server(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if actor.is_server_owner {
        return Err(AppError::Conflict("owner_must_transfer"));
    }
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM server_members WHERE server_id = $1 AND user_id = $2")
        .bind(server_id).bind(user.user_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM read_states WHERE user_id = $1 AND channel_id IN (SELECT id FROM channels WHERE server_id = $2)")
        .bind(user.user_id).bind(server_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "member.leave", "server", &server_id.to_string()).await?;
    tx.commit().await?;
    state.hub.revoke_user(user.user_id, server_id).await;
    state.hub.send_to_user(user.user_id, crate::ws::protocol::ServerFrame::MembershipRevoked { server_id: Some(server_id), channel_id: None }).await;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::NO_CONTENT)
}
