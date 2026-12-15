//! servers — CRUD, icon, settings, delete (S3, plan 4.13).
//! Membership failures are always 404 (N-A6).

pub mod bans;
pub mod channels;
pub mod helpers;
pub mod invites;
pub mod members;
pub mod ownership;

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{can, Action};
use crate::servers::helpers::*;
use crate::AppState;
use axum::{
    extract::{Multipart, Path, State},
    http::StatusCode,
    response::IntoResponse,
    Json,
};
use uuid::Uuid;

pub async fn create_server(
    State(state): State<AppState>,
    user: AuthUser,
    mut mp: Multipart,
) -> AppResult<(StatusCode, Json<serde_json::Value>)> {
    // Any approved user may create (session implies approved). Pending has no session.
    let mut name: Option<String> = None;
    let mut icon_bytes: Option<Vec<u8>> = None;
    while let Some(field) = mp.next_field().await.map_err(|_| AppError::Validation("multipart_bad"))? {
        match field.name() {
            Some("name") => { name = Some(field.text().await.map_err(|_| AppError::Validation("name_bad"))?); }
            Some("icon") => {
                let bytes = field.bytes().await.map_err(|_| AppError::Validation("icon_bad"))?;
                icon_bytes = Some(bytes.to_vec());
            }
            _ => {}
        }
    }
    // Also accept JSON fallback if frontend ever switches: multipart is the frozen contract (ServerCreateDialog).
    let name = name.ok_or(AppError::Validation("name_required"))?.trim().to_string();
    if name.is_empty() || name.chars().count() > 100 {
        return Err(AppError::Validation("name_invalid"));
    }
    let (icon_key, icon_sha) = match &icon_bytes {
        Some(bytes) => {
            let (processed, _kind, sha) = process_image(bytes)?;
            if crate::storage::client(&state.config).is_none() {
                return Err(AppError::ServiceUnavailable);
            }
            let key = format!("icons/{}", Uuid::new_v4());
            put_object(&state, &key, &processed, "image/png").await?;
            (Some(key), Some(sha))
        }
        None => (None, None),
    };
    let mut tx = state.pool.begin().await?;
    let sid: (Uuid,) = sqlx::query_as(
        "INSERT INTO servers(name, icon_key, icon_sha256, owner_id) VALUES ($1,$2,$3,$4) RETURNING id",
    ).bind(&name).bind(&icon_key).bind(&icon_sha).bind(user.user_id)
        .fetch_one(&mut *tx).await?;
    sqlx::query("INSERT INTO server_members(server_id, user_id, role) VALUES ($1,$2,'admin')")
        .bind(sid.0).bind(user.user_id).execute(&mut *tx).await?;
    sqlx::query("INSERT INTO notification_settings(user_id) VALUES ($1) ON CONFLICT (user_id) DO NOTHING")
        .bind(user.user_id).execute(&mut *tx).await.ok();
    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(serde_json::json!({"id": sid.0}))))
}

pub async fn list_servers(
    State(state): State<AppState>,
    user: AuthUser,
) -> AppResult<Json<Vec<ServerDto>>> {
    let rows: Vec<(Uuid, String, Option<String>, Uuid)> = sqlx::query_as(
        "SELECT s.id, s.name, s.icon_key, s.owner_id FROM servers s \
         JOIN server_members sm ON sm.server_id = s.id WHERE sm.user_id = $1 ORDER BY s.created_at ASC",
    ).bind(user.user_id).fetch_all(&state.pool).await?;
    let mut out = Vec::new();
    for (id, name, icon_key, owner_id) in rows {
        // unread_mentions: mentions in channels of this server after last_read (best-effort 0 on error paths).
        let mentions: i64 = sqlx::query_scalar(
            "SELECT count(*) FROM mentions m \
             JOIN messages msg ON msg.id = m.message_id \
             JOIN channels ch ON ch.id = msg.channel_id \
             JOIN read_states rs ON rs.user_id = m.user_id AND rs.channel_id = ch.id \
             WHERE m.user_id = $1 AND ch.server_id = $2 AND msg.created_at > rs.last_read_at",
        ).bind(user.user_id).bind(id).fetch_optional(&state.pool).await
            .map(|o| o.flatten().unwrap_or(0)).unwrap_or(0);
        out.push(ServerDto { id, name, icon_url: icon_url_for(id, icon_key.is_some()), owner_id, unread_mentions: mentions });
    }
    Ok(Json(out))
}

pub async fn get_server(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Json<ServerDto>> {
    let (_actor) = require_member(&state.pool, &user, id).await?;
    let row: Option<(String, Option<String>, Uuid)> = sqlx::query_as(
        "SELECT name, icon_key, owner_id FROM servers WHERE id = $1",
    ).bind(id).fetch_optional(&state.pool).await?;
    let (name, icon_key, owner_id) = row.ok_or(AppError::NotFound)?;
    Ok(Json(ServerDto { id, name, icon_url: icon_url_for(id, icon_key.is_some()), owner_id, unread_mentions: 0 }))
}

pub async fn update_server(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
    mut mp: Multipart,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, id).await?;
    if !can(&actor, Action::ServerSettings, &scope_server(id)) {
        return Err(AppError::Forbidden);
    }
    let mut name: Option<String> = None;
    let mut icon_bytes: Option<Vec<u8>> = None;
    while let Some(field) = mp.next_field().await.map_err(|_| AppError::Validation("multipart_bad"))? {
        match field.name() {
            Some("name") => { name = Some(field.text().await.map_err(|_| AppError::Validation("name_bad"))?); }
            Some("icon") => { icon_bytes = Some(field.bytes().await.map_err(|_| AppError::Validation("icon_bad"))?.to_vec()); }
            _ => {}
        }
    }
    let (icon_key, icon_sha) = match &icon_bytes {
        Some(bytes) => {
            let (processed, _k, sha) = process_image(bytes)?;
            if crate::storage::client(&state.config).is_none() { return Err(AppError::ServiceUnavailable); }
            let key = format!("icons/{}", Uuid::new_v4());
            put_object(&state, &key, &processed, "image/png").await?;
            (Some(key), Some(sha))
        }
        None => (None, None),
    };
    if let Some(n) = &name {
        if n.trim().is_empty() || n.chars().count() > 100 { return Err(AppError::Validation("name_invalid")); }
    }
    sqlx::query(
        "UPDATE servers SET name = COALESCE($2, name), \
         icon_key = COALESCE($3, icon_key), icon_sha256 = COALESCE($4, icon_sha256) WHERE id = $1",
    ).bind(id).bind(name.as_deref()).bind(&icon_key).bind(&icon_sha)
        .execute(&state.pool).await?;
    broadcast_server(&state, id, crate::ws::protocol::ServerFrame::MemberChanged { server_id: id }).await;
    Ok(StatusCode::OK)
}

pub async fn delete_server(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<StatusCode> {
    let actor = require_member(&state.pool, &user, id).await?;
    if !can(&actor, Action::DeleteServer, &scope_server(id)) {
        return Err(AppError::Forbidden);
    }
    // Snapshot members for revoke-all before cascade deletes rows.
    let members: Vec<(Uuid,)> = sqlx::query_as("SELECT user_id FROM server_members WHERE server_id = $1")
        .bind(id).fetch_all(&state.pool).await?;
    let member_ids: Vec<Uuid> = members.into_iter().map(|r| r.0).collect();
    let mut tx = state.pool.begin().await?;
    sqlx::query("DELETE FROM servers WHERE id = $1").bind(id).execute(&mut *tx).await?;
    crate::accounts::applications::audit(&mut tx, user.user_id, "server.delete", "server", &id.to_string()).await?;
    tx.commit().await?;
    // Revoke everyone (disconnect subs/streams of that server), notify each member.
    state.hub.revoke_server_all(id, &member_ids).await;
    for uid in &member_ids {
        state.hub.send_to_user(*uid, crate::ws::protocol::ServerFrame::MembershipRevoked { server_id: Some(id), channel_id: None }).await;
    }
    state.streams.cancel_server(id);
    Ok(StatusCode::NO_CONTENT)
}

pub async fn get_icon(
    State(state): State<AppState>,
    user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<axum::response::Response> {
    let _actor = require_member(&state.pool, &user, id).await?;
    let row: Option<(Option<String>, Option<Vec<u8>>)> = sqlx::query_as(
        "SELECT icon_key, icon_sha256 FROM servers WHERE id = $1",
    ).bind(id).fetch_optional(&state.pool).await?;
    let (key, sha) = row.ok_or(AppError::NotFound)?;
    let key = key.ok_or(AppError::NotFound)?;
    let sha = sha.ok_or(AppError::InternalMsg("icon sha missing".into()))?;
    crate::attachments::serve_object(&state, &user, ServeScope::ServerIcon(id), &key, &sha, None, None, true).await
}

/// Scope for attachment/icon serving (shared with attachments.rs).
#[derive(Debug, Clone, Copy)]
pub enum ServeScope {
    ServerIcon(Uuid),
    Attachment(Uuid),
}
