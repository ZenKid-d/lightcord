//! Shared S3 helpers: actor construction, membership lookups, DTOs, icon processing.
//! Thin wrappers over runtime SQLx queries (no compile-time DB dependency).

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::permissions::{Actor, Role, Scope};
use crate::AppState;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
pub struct ServerDto {
    pub id: Uuid,
    pub name: String,
    pub icon_url: Option<String>,
    pub owner_id: Uuid,
    pub unread_mentions: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ChannelDto {
    pub id: Uuid,
    pub server_id: Uuid,
    pub kind: String,
    pub name: String,
    pub position: i32,
    pub unread: i64,
    pub mentions: i64,
}

#[derive(Debug, Clone, Serialize)]
pub struct MemberDto {
    pub user_id: Uuid,
    pub nickname: String,
    pub avatar_url: Option<String>,
    pub presence: String,
    pub role: String,
}

pub async fn server_exists(pool: &PgPool, server_id: Uuid) -> AppResult<bool> {
    let row: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM servers WHERE id = $1)")
        .bind(server_id).fetch_optional(pool).await?;
    Ok(row.is_some())
}

/// Load actor for `user` inside `server_id`. Non-member -> None (caller maps to 404).
pub async fn load_actor(
    pool: &PgPool,
    user: &AuthUser,
    server_id: Uuid,
) -> AppResult<Option<Actor>> {
    let owner_row: Option<(Uuid,)> = sqlx::query_as("SELECT owner_id FROM servers WHERE id = $1")
        .bind(server_id).fetch_optional(pool).await?;
    let Some((owner_id,)) = owner_row else { return Ok(None) };
    let is_owner = owner_id == user.user_id;
    let role_row: Option<(String,)> = sqlx::query_as(
        "SELECT role FROM server_members WHERE server_id = $1 AND user_id = $2",
    ).bind(server_id).bind(user.user_id).fetch_optional(pool).await?;
    match role_row {
        Some((role,)) => {
            let r = if role == "admin" { Role::Admin } else { Role::Member };
            Ok(Some(Actor::server_member(user.user_id, r, is_owner)))
        }
        None => {
            if is_owner {
                // Invariant repair path: owner without member row (should not happen; tx maintains it).
                Ok(Some(Actor::server_member(user.user_id, Role::Admin, true)))
            } else { Ok(None) }
        }
    }
}

/// Require membership or 404 (N-A6: non-member always 404).
pub async fn require_member(
    pool: &PgPool,
    user: &AuthUser,
    server_id: Uuid,
) -> AppResult<Actor> {
    match load_actor(pool, user, server_id).await? {
        Some(a) => Ok(a),
        None => Err(AppError::NotFound),
    }
}

pub fn scope_server(server_id: Uuid) -> Scope {
    Scope { server_id: Some(server_id), channel_id: None, dm_thread_id: None }
}
pub fn scope_channel(server_id: Uuid, channel_id: Uuid) -> Scope {
    Scope { server_id: Some(server_id), channel_id: Some(channel_id), dm_thread_id: None }
}

pub fn avatar_url_for(user_id: Uuid, has_avatar: bool) -> Option<String> {
    if has_avatar { Some(format!("/api/users/{user_id}/avatar")) } else { None }
}
pub fn icon_url_for(server_id: Uuid, has_icon: bool) -> Option<String> {
    if has_icon { Some(format!("/api/servers/{server_id}/icon")) } else { None }
}

/// Magic-byte sniffing for images (plan 4.5). Returns inline kind or None.
pub fn sniff_image_kind(bytes: &[u8]) -> Option<&'static str> {
    if bytes.len() >= 8 && &bytes[0..8] == b"\x89PNG\r\n\x1a\n" { return Some("png"); }
    if bytes.len() >= 3 && &bytes[0..3] == b"\xff\xd8\xff" { return Some("jpeg"); }
    if bytes.len() >= 6 && (&bytes[0..6] == b"GIF87a" || &bytes[0..6] == b"GIF89a") { return Some("gif"); }
    if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" { return Some("webp"); }
    None
}

pub const OTHER_IMAGE_KINDS: &[&str] = &["png", "jpeg", "gif", "webp"];

pub const MAX_IMAGE_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_IMAGE_PIXELS: u64 = 40_000_000;

/// Decode (pixel-capped), re-encode to <=512px, strip EXIF by re-encoding.
/// Returns encoded bytes. Errors map to 415.
pub fn process_image(bytes: &[u8]) -> AppResult<(Vec<u8>, String, Vec<u8>)> {
    let kind = sniff_image_kind(bytes).ok_or(AppError::UnsupportedMediaType)?;
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(AppError::PayloadTooLarge);
    }
    let img = image::load_from_memory(bytes).map_err(|_| AppError::UnsupportedMediaType)?;
    let (w, h) = (img.width() as u64, img.height() as u64);
    if w.saturating_mul(h) > MAX_IMAGE_PIXELS {
        return Err(AppError::PayloadTooLarge);
    }
    let resized = img.thumbnail(512, 512);
    let mut out: Vec<u8> = Vec::new();
    {
        use std::io::Cursor;
        let mut cur = Cursor::new(&mut out);
        let fmt = match kind {
            "png" => image::ImageFormat::Png,
            "jpeg" => image::ImageFormat::Jpeg,
            "gif" => image::ImageFormat::Gif,
            _ => image::ImageFormat::WebP,
        };
        resized.write_to(&mut cur, fmt).map_err(|_| AppError::UnsupportedMediaType)?;
    }
    let sha: Vec<u8> = Sha256::digest(&out).to_vec();
    Ok((out, kind.to_string(), sha))
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex_encode(&Sha256::digest(bytes))
}
pub fn hex_encode(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

pub async fn put_object(
    state: &AppState,
    key: &str,
    bytes: &[u8],
    content_type: &str,
) -> AppResult<()> {
    let Some(client) = crate::storage::client(&state.config) else {
        return Err(AppError::ServiceUnavailable);
    };
    let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
    client.put_object()
        .bucket(bucket)
        .key(key)
        .body(bytes.to_vec().into())
        .content_type(content_type)
        .send().await
        .map_err(|e| AppError::InternalMsg(format!("s3 put: {e}")))?;
    Ok(())
}

pub async fn broadcast_server(state: &AppState, server_id: Uuid, frame: crate::ws::protocol::ServerFrame) {
    state.hub.broadcast(&format!("server:{server_id}"), frame).await;
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sniff_png_jpeg() {
        assert_eq!(sniff_image_kind(b"\x89PNG\r\n\x1a\nxxxx"), Some("png"));
        assert_eq!(sniff_image_kind(b"\xff\xd8\xff\xe0xxxx"), Some("jpeg"));
        assert_eq!(sniff_image_kind(b"GIF89axxxx"), Some("gif"));
        assert_eq!(sniff_image_kind(b"RIFFxxxxWEBP"), Some("webp"));
        assert_eq!(sniff_image_kind(b"<script>"), None);
    }
}
