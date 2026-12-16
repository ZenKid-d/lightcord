//! accounts::applications — registration application lifecycle endpoints (plan 4.11, S2).

use crate::auth::password::{hash_password, validate_password, verify_dummy, verify_password};
use crate::auth::session::generate_token;
use crate::auth::session::hash_token;
use crate::error::{AppError, AppResult};
use crate::AppState;
use axum::{extract::{ConnectInfo, State}, http::{HeaderMap, StatusCode}, response::IntoResponse, Json};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use std::net::{IpAddr, SocketAddr};
use std::time::Duration;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct RegisterReq {
    pub nickname: String,
    pub email: String,
    pub password: String,
    // is_instance_owner and any other extra fields are ignored by design (serde default).
}

#[derive(Debug, Serialize)]
pub struct RegisterResp {
    pub status: String,
    pub submitted_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct LoginReq {
    pub login: String,
    pub password: String,
}

#[derive(Debug, Serialize)]
pub struct MeResp {
    pub id: Uuid,
    pub nickname: String,
    pub email: String,
    pub is_instance_owner: bool,
    pub avatar_url: Option<String>,
    pub presence: String,
}

fn client_ip(state: &AppState, headers: &HeaderMap, peer: Option<SocketAddr>) -> IpAddr {
    crate::http::client_ip(state, headers, peer)
}

pub async fn register(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<RegisterReq>,
) -> AppResult<(StatusCode, Json<RegisterResp>)> {
    let ip = client_ip(&state, &headers, Some(peer));
    if !state.limiter.allow_ip_register(ip) {
        return Err(AppError::TooManyRequests);
    }
    if !crate::accounts::validation::valid_nickname(&req.nickname) {
        return Err(AppError::Validation("nickname_invalid"));
    }
    if !crate::accounts::validation::valid_email(&req.email) {
        return Err(AppError::Validation("email_invalid"));
    }
    validate_password(&req.password).map_err(|c| AppError::Validation(match c {
        "password_too_short" => "password_too_short",
        _ => "password_too_long",
    }))?;
    let hash = hash_password(&req.password).map_err(|_| AppError::InternalMsg("hash failed".into()))?;

    // Conflict among users and pending applications (accepted disclosure for closed instance, R8).
    let dup_user: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM users WHERE nickname = $1::citext OR email = $2::citext)",
    )
    .bind(&req.nickname).bind(&req.email)
    .fetch_optional(&state.pool).await?;
    if dup_user.is_some() {
        return Err(AppError::Conflict(if nickname_taken_by_user(&state.pool, &req.nickname).await { "nickname_taken" } else { "email_taken" }));
    }
    let dup_pending_name: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM registration_applications WHERE status='pending' AND nickname = $1::citext)",
    ).bind(&req.nickname).fetch_optional(&state.pool).await?;
    if dup_pending_name.is_some() { return Err(AppError::Conflict("nickname_taken")); }
    let dup_pending_mail: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM registration_applications WHERE status='pending' AND email = $1::citext)",
    ).bind(&req.email).fetch_optional(&state.pool).await?;
    if dup_pending_mail.is_some() { return Err(AppError::Conflict("email_taken")); }

    let row: (Uuid, DateTime<Utc>) = sqlx::query_as(
        "INSERT INTO registration_applications(nickname, email, password_hash, status) \
         VALUES ($1::citext, $2::citext, $3, 'pending') RETURNING id, created_at",
    )
    .bind(&req.nickname).bind(&req.email).bind(&hash)
    .fetch_one(&state.pool).await?;
    // Owner push (default off) is handled by push stage; counter updates via WS unread.updated.
    notify_owner_pending(&state).await;
    Ok((StatusCode::ACCEPTED, Json(RegisterResp { status: "pending".into(), submitted_at: row.1 })))
}

async fn nickname_taken_by_user(pool: &PgPool, nickname: &str) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM users WHERE nickname = $1::citext)")
        .bind(nickname).fetch_optional(pool).await.ok().flatten().unwrap_or(false)
}

async fn notify_owner_pending(state: &AppState) {
    // Best-effort: broadcast unread.updated to instance owner topic (presence of owner conn optional).
    if let Some(owner_id) = instance_owner_id(&state.pool).await {
        state.hub.broadcast(
            &format!("user:{owner_id}"),
            crate::ws::protocol::ServerFrame::UnreadUpdated { user_id: owner_id },
        ).await;
    }
}

pub async fn instance_owner_id(pool: &PgPool) -> Option<Uuid> {
    sqlx::query_scalar::<_, Uuid>("SELECT id FROM users WHERE is_instance_owner LIMIT 1")
        .fetch_optional(pool).await.ok().flatten()
}

pub async fn pending_count(pool: &PgPool) -> i64 {
    sqlx::query_scalar::<_, i64>("SELECT count(*) FROM registration_applications WHERE status='pending'")
        .fetch_one(pool).await.unwrap_or(0)
}

struct FoundUser { id: Uuid, hash: String, is_owner: bool }

pub async fn login(
    State(state): State<AppState>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    headers: HeaderMap,
    Json(req): Json<LoginReq>,
) -> AppResult<axum::response::Response> {
    let ip = client_ip(&state, &headers, Some(peer));
    if !state.limiter.allow_ip_login(ip) {
        return Err(AppError::TooManyRequests);
    }
    let login_norm = req.login.trim().to_lowercase();
    // 1) users first (citext = case-insensitive)
    let user_row: Option<(Uuid, String, bool)> = sqlx::query_as(
        "SELECT id, password_hash, is_instance_owner FROM users WHERE nickname = $1::citext OR email = $1::citext",
    )
    .bind(&login_norm)
    .fetch_optional(&state.pool).await?;

    if let Some((uid, hash, is_owner)) = user_row {
        if verify_password(&req.password, &hash) {
            state.limiter.clear_wrong_password(&login_norm);
            let (token, _sid) = crate::auth::extractor::create_session(&state.pool, uid).await?;
            let secure = crate::http::is_secure_request(&state, &headers);
            let mut resp = axum::response::IntoResponse::into_response(Json(MeResp {
                id: uid,
                nickname: login_norm.clone(),
                email: String::new(),
                is_instance_owner: is_owner,
                avatar_url: None,
                presence: "online".into(),
            }));
            crate::auth::extractor::set_cookie(resp.headers_mut(), &token, secure);
            return Ok(resp);
        }
        let delay = state.limiter.record_wrong_password(&login_norm);
        if !delay.is_zero() { tokio::time::sleep(delay).await; }
        return Err(AppError::InvalidCredentials);
    }

    // 2) latest application by nickname/email
    let app_row: Option<(Uuid, Option<String>, String, DateTime<Utc>, Option<DateTime<Utc>>)> = sqlx::query_as(
        "SELECT id, password_hash, status, created_at, decided_at FROM registration_applications \
         WHERE nickname = $1::citext OR email = $1::citext ORDER BY created_at DESC LIMIT 1",
    )
    .bind(&login_norm)
    .fetch_optional(&state.pool).await?;

    match app_row {
        None => {
            verify_dummy(&req.password);
            Err(AppError::InvalidCredentials)
        }
        Some((_id, None, _status, _created, _decided)) => {
            verify_dummy(&req.password);
            Err(AppError::InvalidCredentials)
        }
        Some((app_id, Some(hash), status, created_at, decided_at)) => {
            if !verify_password(&req.password, &hash) {
                let delay = state.limiter.record_wrong_password(&login_norm);
                if !delay.is_zero() { tokio::time::sleep(delay).await; }
                return Err(AppError::InvalidCredentials);
            }
            match status.as_str() {
                "pending" => {
                    if Utc::now() - created_at > chrono::TimeDelta::days(30) {
                        let _ = sqlx::query(
                            "UPDATE registration_applications SET status='expired', decided_at=now() WHERE id=$1 AND status='pending'",
                        ).bind(app_id).execute(&state.pool).await;
                        return Err(AppError::ApplicationExpired { submitted_at: created_at });
                    }
                    Err(AppError::AccountPending { submitted_at: created_at })
                }
                "rejected" => Err(AppError::AccountRejected),
                "expired" => Err(AppError::ApplicationExpired { submitted_at: created_at }),
                "approved" => Err(AppError::InvalidCredentials), // user row should exist; defensive
                _ => { let _ = decided_at; Err(AppError::InvalidCredentials) }
            }
        }
    }
}

pub async fn logout(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
) -> AppResult<axum::response::Response> {
    state.hub.close_session(user.session_id).await;
    crate::auth::extractor::delete_session(&state.pool, user.session_id).await?;
    let secure = false;
    let mut resp = StatusCode::NO_CONTENT.into_response();
    if let Ok(v) = axum::http::HeaderValue::from_str(&crate::auth::extractor::clear_cookie_header(secure)) {
        resp.headers_mut().insert(axum::http::header::SET_COOKIE, v);
    }
    Ok(resp)
}

pub async fn me(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
) -> AppResult<Json<MeResp>> {
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT nickname::text, email::text, avatar_key FROM users WHERE id = $1",
    ).bind(user.user_id).fetch_optional(&state.pool).await?;
    let (nickname, email, avatar_key) = row.ok_or(AppError::Unauthorized)?;
    let presence = state.presence.presence(user.user_id, std::time::Instant::now());
    Ok(Json(MeResp {
        id: user.user_id,
        nickname,
        email,
        is_instance_owner: user.is_instance_owner,
        avatar_url: avatar_key.map(|_k| format!("/api/users/{}/avatar", user.user_id)),
        presence: presence.as_str().to_string(),
    }))
}

#[derive(Debug, Serialize)]
pub struct ApplicationDto {
    pub id: Uuid,
    pub nickname: String,
    pub email: String,
    pub status: String,
    pub submitted_at: DateTime<Utc>,
}

pub async fn list_applications(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
    axum::extract::Query(q): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> AppResult<Json<Vec<ApplicationDto>>> {
    if !user.is_instance_owner { return Err(AppError::Forbidden); }
    let status = q.get("status").map(|s| s.as_str()).unwrap_or("pending");
    let rows: Vec<(Uuid, String, String, String, DateTime<Utc>)> = sqlx::query_as(
        "SELECT id, nickname::text, email::text, status, created_at FROM registration_applications \
         WHERE status = $1 ORDER BY created_at ASC LIMIT 200",
    )
    .bind(status).fetch_all(&state.pool).await?;
    Ok(Json(rows.into_iter().map(|(id, nickname, email, status, created_at)| ApplicationDto {
        id, nickname, email, status, submitted_at: created_at,
    }).collect()))
}

pub async fn approve_application(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> AppResult<StatusCode> {
    if !user.is_instance_owner { return Err(AppError::Forbidden); }
    decide(&state, user.user_id, id, true).await?;
    Ok(StatusCode::OK)
}

pub async fn reject_application(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
    axum::extract::Path(id): axum::extract::Path<Uuid>,
) -> AppResult<StatusCode> {
    if !user.is_instance_owner { return Err(AppError::Forbidden); }
    decide(&state, user.user_id, id, false).await?;
    Ok(StatusCode::OK)
}

async fn decide(state: &AppState, actor_id: Uuid, app_id: Uuid, approve: bool) -> AppResult<()> {
    let mut tx = state.pool.begin().await?;
    let row: Option<(String, String, Option<String>, String)> = sqlx::query_as(
        "SELECT nickname::text, email::text, password_hash, status FROM registration_applications \
         WHERE id = $1 FOR UPDATE",
    ).bind(app_id).fetch_optional(&mut *tx).await?;
    let (nickname, email, hash_opt, status) = row.ok_or(AppError::NotFound)?;
    if status != "pending" {
        return Err(AppError::Conflict("application_not_pending"));
    }
    if approve {
        let hash = hash_opt.ok_or(AppError::InternalMsg("missing application hash".into()))?;
        // Conflict with existing user -> 409, application stays pending (tx rollback via drop).
        let exists: Option<(bool,)> = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM users WHERE nickname = $1::citext OR email = $2::citext)",
        ).bind(&nickname).bind(&email).fetch_optional(&mut *tx).await?;
        if exists.is_some() {
            return Err(AppError::Conflict("nickname_or_email_taken"));
        }
        sqlx::query(
            "INSERT INTO users(nickname, email, password_hash, is_instance_owner) VALUES ($1::citext,$2::citext,$3,false)",
        ).bind(&nickname).bind(&email).bind(&hash).execute(&mut *tx).await?;
        sqlx::query(
            "UPDATE registration_applications SET status='approved', decided_at=now(), decided_by=$1, password_hash=NULL WHERE id=$2",
        ).bind(actor_id).bind(app_id).execute(&mut *tx).await?;
        audit(&mut tx, actor_id, "application.approve", "registration_application", &app_id.to_string()).await?;
    } else {
        sqlx::query(
            "UPDATE registration_applications SET status='rejected', decided_at=now(), decided_by=$1 WHERE id=$2",
        ).bind(actor_id).bind(app_id).execute(&mut *tx).await?;
        audit(&mut tx, actor_id, "application.reject", "registration_application", &app_id.to_string()).await?;
    }
    tx.commit().await?;
    Ok(())
}

pub async fn audit(
    conn: &mut sqlx::PgConnection,
    actor_id: Uuid,
    action: &str,
    target_type: &str,
    target_id: &str,
) -> AppResult<()> {
    sqlx::query("INSERT INTO audit_log(actor_id, action, target_type, target_id) VALUES ($1,$2,$3,$4)")
        .bind(actor_id).bind(action).bind(target_type).bind(target_id)
        .execute(conn).await?;
    Ok(())
}

#[derive(Debug, Deserialize)]
pub struct ResetPasswordReq { pub new_password: String }

pub async fn reset_password_admin(
    State(state): State<AppState>,
    user: crate::auth::extractor::AuthUser,
    axum::extract::Path(target_id): axum::extract::Path<Uuid>,
    Json(req): Json<ResetPasswordReq>,
) -> AppResult<StatusCode> {
    if !user.is_instance_owner { return Err(AppError::Forbidden); }
    validate_password(&req.new_password).map_err(|_| AppError::Validation("password_invalid"))?;
    let hash = hash_password(&req.new_password).map_err(|_| AppError::InternalMsg("hash failed".into()))?;
    state.hub.close_user(target_id).await;
    let mut tx = state.pool.begin().await?;
    sqlx::query("UPDATE users SET password_hash = $1 WHERE id = $2")
        .bind(&hash).bind(target_id).execute(&mut *tx).await?;
    // push subs die with sessions cascade; delete explicitly for the hub-closed sessions too.
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id = $1").bind(target_id).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(target_id).execute(&mut *tx).await?;
    audit(&mut tx, user.user_id, "user.password_reset", "user", &target_id.to_string()).await?;
    tx.commit().await?;
    let _ = generate_token(); let _ = hash_token("x"); let _ = Duration::from_secs(0);
    Ok(StatusCode::OK)
}
