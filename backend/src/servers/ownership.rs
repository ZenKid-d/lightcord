//! ownership — transfer with FOR UPDATE invariant (S3).

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{extract::{Path, State}, http::StatusCode, Json};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct TransferReq { pub user_id: Uuid }

pub async fn transfer_ownership(
    State(state): State<AppState>,
    user: AuthUser,
    Path(server_id): Path<Uuid>,
    Json(req): Json<TransferReq>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, server_id).await?;
    if !can(&actor, Action::TransferOwnership, &scope_server(server_id)) {
        return Err(AppError::Forbidden);
    }
    if req.user_id == user.user_id { return Err(AppError::Validation("already_owner")); }
    let mut tx = state.pool.begin().await?;
    // Lock server row; verify target is a member.
    let owner_row: Option<(Uuid,)> = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1 FOR UPDATE")
        .bind(server_id).fetch_optional(&mut *tx).await?;
    let Some((current_owner,)) = owner_row else { return Err(AppError::NotFound) };
    if current_owner != user.user_id { return Err(AppError::Forbidden); }
    let target: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM server_members WHERE server_id = $1 AND user_id = $2 FOR UPDATE",
    ).bind(server_id).bind(req.user_id).fetch_optional(&mut *tx).await?;
    if target.is_none() { return Err(AppError::Validation("target_not_member")); }
    // Invariant: new owner gets admin row; old owner keeps admin row (stays admin).
    sqlx::query("UPDATE server_members SET role = 'admin' WHERE server_id = $1 AND user_id = $2")
        .bind(server_id).bind(req.user_id).execute(&mut *tx).await?;
    sqlx::query("UPDATE servers SET owner_id = $1 WHERE id = $2")
        .bind(req.user_id).bind(server_id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "ownership.transfer", "server", &server_id.to_string()).await?;
    tx.commit().await?;
    broadcast_server(&state, server_id, crate::ws::protocol::ServerFrame::MemberChanged { server_id }).await;
    Ok(StatusCode::OK)
}
