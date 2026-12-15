//! profile — PATCH /api/me, PUT/GET avatar (S2 frontend contract + plan 4.5).
//! Avatar: multipart field "avatar", magic bytes, ≤2MiB, re-encode ≤512px, EXIF stripped.

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::servers::helpers::{process_image, put_object};
use crate::AppState;
use axum::{
    extract::{Multipart, Path, State},
    http::{header, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct PatchMeReq { pub nickname: Option<String> }

#[derive(Debug, Serialize)]
pub struct MeDto {
    pub id: Uuid,
    pub nickname: String,
    pub email: String,
    pub avatar_url: Option<String>,
    pub presence: String,
    pub is_instance_owner: bool,
}

async fn load_me(state: &AppState, user: &AuthUser) -> AppResult<MeDto> {
    let row: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT nickname::text, email::text, avatar_key FROM users WHERE id = $1",
    ).bind(user.user_id).fetch_optional(&state.pool).await?;
    let (nickname, email, avatar_key) = row.ok_or(AppError::Unauthorized)?;
    Ok(MeDto {
        id: user.user_id,
        nickname,
        email,
        avatar_url: avatar_key.as_ref().map(|_| format!("/api/users/{}/avatar", user.user_id)),
        presence: state.presence.presence(user.user_id, std::time::Instant::now()).as_str().to_string(),
        is_instance_owner: user.is_instance_owner,
    })
}

pub async fn patch_me(
    State(state): State<AppState>,
    user: AuthUser,
    Json(req): Json<PatchMeReq>,
) -> AppResult<Json<MeDto>> {
    if let Some(nick) = &req.nickname {
        let nick = nick.trim();
        if !crate::accounts::validation::valid_nickname(nick) {
            return Err(AppError::Validation("nickname_invalid"));
        }
        let dup: Option<(i64,)> = sqlx::query_as(
            "SELECT 1 FROM users WHERE nickname = $1::citext AND id <> $2",
        ).bind(nick).bind(user.user_id).fetch_optional(&state.pool).await?;
        if dup.is_some() { return Err(AppError::Conflict("nickname_taken")); }
        sqlx::query("UPDATE users SET nickname = $1::citext WHERE id = $2")
            .bind(nick).bind(user.user_id).execute(&state.pool).await?;
    }
    Ok(Json(load_me(&state, &user).await?))
}

pub async fn put_avatar(
    State(state): State<AppState>,
    user: AuthUser,
    mut mp: Multipart,
) -> AppResult<Json<MeDto>> {
    let mut file_bytes: Option<Vec<u8>> = None;
    while let Some(field) = mp.next_field().await.map_err(|_| AppError::Validation("multipart_bad"))? {
        if field.name() == Some("avatar") {
            file_bytes = Some(field.bytes().await.map_err(|_| AppError::Validation("avatar_bad"))?.to_vec());
        }
    }
    let bytes = file_bytes.ok_or(AppError::Validation("avatar_required"))?;
    let (processed, kind, sha) = process_image(&bytes)?;
    if crate::storage::client(&state.config).is_none() {
        return Err(AppError::ServiceUnavailable);
    }
    let key = format!("avatars/{}", Uuid::new_v4());
    let ct = match kind.as_str() { "png" => "image/png", "jpeg" => "image/jpeg", "gif" => "image/gif", _ => "image/webp" };
    put_object(&state, &key, &processed, ct).await?;
    sqlx::query("UPDATE users SET avatar_key = $1, avatar_sha256 = $2 WHERE id = $3")
        .bind(&key).bind(&sha).bind(user.user_id).execute(&state.pool).await?;
    Ok(Json(load_me(&state, &user).await?))
}

pub async fn get_avatar_me(
    State(state): State<AppState>,
    user: AuthUser,
) -> AppResult<Response> {
    get_avatar_for(&state, user.user_id).await
}

pub async fn get_avatar(
    State(state): State<AppState>,
    _user: AuthUser,
    Path(id): Path<Uuid>,
) -> AppResult<Response> {
    get_avatar_for(&state, id).await
}

async fn get_avatar_for(state: &AppState, user_id: Uuid) -> AppResult<Response> {
    let row: Option<(Option<String>, Option<Vec<u8>>)> = sqlx::query_as(
        "SELECT avatar_key, avatar_sha256 FROM users WHERE id = $1",
    ).bind(user_id).fetch_optional(&state.pool).await?;
    let (key, sha) = row.ok_or(AppError::NotFound)?;
    let key = key.ok_or(AppError::NotFound)?;
    let sha = sha.ok_or(AppError::InternalMsg("avatar sha missing".into()))?;
    let etag = format!("\"{}\"", crate::servers::helpers::hex_encode(&sha));
    let Some(client) = crate::storage::client(&state.config) else {
        return Err(AppError::ServiceUnavailable);
    };
    let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
    let obj = client.get_object().bucket(bucket).key(&key).send().await
        .map_err(|e| AppError::InternalMsg(format!("s3 get avatar: {e}")))?;
    let bytes = obj.body.collect().await.map_err(|e| AppError::InternalMsg(format!("s3 body: {e}")))?.into_bytes();
    let mut resp = axum::body::Body::from(bytes).into_response();
    resp.headers_mut().insert(header::ETAG, HeaderValue::from_str(&etag).unwrap_or_else(|_| HeaderValue::from_static("\"\"")));
    resp.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    resp.headers_mut().insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    resp.headers_mut().insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    let _ = StatusCode::OK;
    Ok(resp)
}
