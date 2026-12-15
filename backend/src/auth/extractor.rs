use crate::auth::session::{hash_token, SESSION_COOKIE, SESSION_TTL_DAYS, SLIDING_THRESHOLD_DAYS};
use crate::error::{AppError, AppResult};
use axum::{extract::FromRequestParts, http::{header, request::Parts, HeaderValue}};
use chrono::{Duration, Utc};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct AuthUser {
    pub user_id: Uuid,
    pub session_id: Uuid,
    pub is_instance_owner: bool,
    pub nickname: String,
}

pub fn session_cookie_header(token: &str, secure: bool) -> String {
    let mut s = format!(
        "{SESSION_COOKIE}={token}; HttpOnly; Path=/; Max-Age={}; SameSite=Lax",
        SESSION_TTL_DAYS * 24 * 3600
    );
    if secure { s.push_str("; Secure"); }
    s
}

pub fn clear_cookie_header(secure: bool) -> String {
    let mut s = format!("{SESSION_COOKIE}=; HttpOnly; Path=/; Max-Age=0; SameSite=Lax");
    if secure { s.push_str("; Secure"); }
    s
}

fn parse_cookie(headers: &axum::http::HeaderMap) -> Option<String> {
    let raw = headers.get(header::COOKIE)?.to_str().ok()?;
    for part in raw.split(';') {
        let part = part.trim();
        if let Some(v) = part.strip_prefix(&format!("{SESSION_COOKIE}=")) {
            if !v.is_empty() { return Some(v.to_string()); }
        }
    }
    None
}

/// Validate the session cookie against the DB. Used by extractors and the WS upgrade path.
/// On success returns (user, maybe renewed cookie value if sliding extended the DB row;
/// the HTTP layer is responsible for re-issuing the cookie — heartbeat never extends).
pub async fn validate_session(
    pool: &PgPool,
    headers: &axum::http::HeaderMap,
) -> AppResult<AuthUser> {
    let token = parse_cookie(headers).ok_or(AppError::Unauthorized)?;
    if token.len() < 16 {
        return Err(AppError::Unauthorized);
    }
    let th = hash_token(&token);
    let row: Option<(Uuid, Uuid, bool, String, chrono::DateTime<Utc>, chrono::DateTime<Utc>)> = sqlx::query_as(
        "SELECT s.id, u.id, u.is_instance_owner, u.nickname::text, s.expires_at, s.last_seen_at \
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = $1",
    )
    .bind(&th)
    .fetch_optional(pool)
    .await?;
    let (session_id, user_id, is_owner, nickname, expires_at, last_seen) = row.ok_or(AppError::Unauthorized)?;
    if expires_at <= Utc::now() {
        return Err(AppError::Unauthorized);
    }
    // Sliding: extend DB row only (cookie re-issue happens on HTTP responses via MaybeRenew).
    let remaining = expires_at - Utc::now();
    if remaining < Duration::days(SLIDING_THRESHOLD_DAYS) {
        let new_exp = Utc::now() + Duration::days(SESSION_TTL_DAYS);
        let _ = sqlx::query("UPDATE sessions SET expires_at = $1 WHERE id = $2")
            .bind(new_exp).bind(session_id).execute(pool).await;
    }
    if Utc::now() - last_seen >= Duration::days(1) {
        let _ = sqlx::query("UPDATE sessions SET last_seen_at = now() WHERE id = $1")
            .bind(session_id).execute(pool).await;
    }
    Ok(AuthUser { user_id, session_id, is_instance_owner: is_owner, nickname })
}

pub async fn create_session(pool: &PgPool, user_id: Uuid) -> AppResult<(String, Uuid)> {
    let token = crate::auth::session::generate_token();
    let th = hash_token(&token);
    let exp = Utc::now() + Duration::days(SESSION_TTL_DAYS);
    let row: (Uuid,) = sqlx::query_as(
        "INSERT INTO sessions(user_id, token_hash, expires_at) VALUES ($1,$2,$3) RETURNING id",
    )
    .bind(user_id).bind(&th).bind(exp)
    .fetch_one(pool).await?;
    Ok((token, row.0))
}

pub async fn delete_session(pool: &PgPool, session_id: Uuid) -> AppResult<()> {
    // push_subscriptions.session_id FK cascade removes that session's subs.
    sqlx::query("DELETE FROM sessions WHERE id = $1").bind(session_id).execute(pool).await?;
    Ok(())
}

pub async fn delete_all_user_sessions(pool: &PgPool, user_id: Uuid) -> AppResult<()> {
    sqlx::query("DELETE FROM sessions WHERE user_id = $1").bind(user_id).execute(pool).await?;
    Ok(())
}

impl FromRequestParts<crate::AppState> for AuthUser {
    type Rejection = AppError;
    async fn from_request_parts(parts: &mut Parts, state: &crate::AppState) -> Result<Self, Self::Rejection> {
        validate_session(&state.pool, &parts.headers).await
    }
}

/// Helper for handlers that need to attach/renew the cookie on response.
pub fn set_cookie(resp_headers: &mut axum::http::HeaderMap, token: &str, secure: bool) {
    if let Ok(v) = HeaderValue::from_str(&session_cookie_header(token, secure)) {
        resp_headers.insert(header::SET_COOKIE, v);
    }
}
