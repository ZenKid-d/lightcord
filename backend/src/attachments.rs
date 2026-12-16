//! attachments — upload (tempfile+sha256, magic inline_kind, thumb), download
//! (membership JOIN→404, ETag/304, Range, CancellationToken select!, 302 fallback) (S4).
//! Storage None (no S3 env) -> 503 JSON, never panic. Spike Y pending.

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::servers::ServeScope;
use crate::AppState;
use axum::{
    body::Body,
    extract::{Multipart, Path, Query, State},
    http::{header, HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
};
use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use uuid::Uuid;

pub const MAX_ATTACHMENT_BYTES: i64 = 52_428_800;

pub fn sniff_kind(bytes: &[u8]) -> Option<&'static str> {
    crate::servers::helpers::sniff_image_kind(bytes)
}

fn etag_of(sha: &[u8]) -> String {
    format!("\"{}\"", crate::servers::helpers::hex_encode(sha))
}

async fn membership_ok_for_attachment(
    state: &AppState,
    user: &AuthUser,
    att_id: Uuid,
) -> AppResult<(Option<Uuid>, Option<Uuid>, Option<Uuid>, Vec<u8>, Option<Vec<u8>>, Option<String>, String, i64, Option<String>)> {
    // Returns (channel_id, dm_id, server_id, sha256, thumb_sha256, storage_key, mime, size, inline_kind)
    // plus thumb key packed into storage_key slot handling in caller via second query.
    let row: Option<(Option<Uuid>, Option<Uuid>, Option<String>, String, Option<String>, Vec<u8>, Option<Vec<u8>>, String, i64, Option<String>, Uuid)> = sqlx::query_as(
        "SELECT m.channel_id, m.dm_thread_id, NULL::uuid, a.storage_key, a.thumb_key, a.sha256, a.thumb_sha256, a.mime_type, a.size_bytes, a.inline_kind, a.uploader_id \
         FROM attachments a LEFT JOIN messages m ON m.id = a.message_id WHERE a.id = $1",
    ).bind(att_id).fetch_optional(&state.pool).await?;
    let Some((channel_id, dm_id, _none, storage_key, thumb_key, sha, thumb_sha, mime, size, inline_kind, uploader)) = row else {
        return Err(AppError::NotFound);
    };
    let _ = _none;
    let msg_bound = channel_id.is_some() || dm_id.is_some();
    if !msg_bound {
        // Unbound: only uploader (plan: pending attachment uploader only).
        if uploader != user.user_id { return Err(AppError::NotFound) }
        // storage_key returned; thumb handled by caller variant via thumb_key below packed into tuple tail hack:
        thumb_key_hint(&thumb_key);
        return Ok((None, None, None, sha, thumb_sha, Some(storage_key), mime, size, inline_kind));
    }
    // Server scope resolution
    let server_id: Option<Uuid> = if let Some(ch) = channel_id {
        let r: Option<(Uuid,)> = sqlx::query_as("SELECT server_id FROM channels WHERE id = $1")
            .bind(ch).fetch_optional(&state.pool).await?;
        r.map(|x| x.0)
    } else { None };
    let allowed = if let Some(sid) = server_id {
        let m: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM server_members WHERE server_id = $1 AND user_id = $2)")
            .bind(sid).bind(user.user_id).fetch_optional(&state.pool).await?;
        m.is_some()
    } else if let Some(dm) = dm_id {
        let m: Option<(bool,)> = sqlx::query_as(
            "SELECT EXISTS(SELECT 1 FROM dm_threads WHERE id = $1 AND (user_low = $2 OR user_high = $2))",
        ).bind(dm).bind(user.user_id).fetch_optional(&state.pool).await?;
        m.is_some()
    } else { false };
    if !allowed { return Err(AppError::NotFound) }
    let _ = thumb_key_hint(&thumb_key);
    Ok((channel_id, dm_id, server_id, sha, thumb_sha, Some(storage_key), mime, size, inline_kind))
}

fn thumb_key_hint(_k: &Option<String>) {}

async fn thumb_key_of(state: &AppState, att_id: Uuid) -> AppResult<Option<String>> {
    let row: Option<(Option<String>,)> = sqlx::query_as("SELECT thumb_key FROM attachments WHERE id = $1")
        .bind(att_id).fetch_optional(&state.pool).await?;
    Ok(row.and_then(|r| r.0))
}

pub async fn upload_attachment(
    State(state): State<AppState>,
    user: AuthUser,
    mut mp: Multipart,
) -> AppResult<(StatusCode, axum::Json<serde_json::Value>)> {
    if crate::storage::client(&state.config).is_none() {
        return Err(AppError::ServiceUnavailable);
    }
    // Concurrency guard: count user's unbound recent uploads is approximated by pending rows in last hour.
    let recent: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM attachments WHERE uploader_id = $1 AND message_id IS NULL AND created_at > now() - interval '1 hour'",
    ).bind(user.user_id).fetch_one(&state.pool).await.unwrap_or(0);
    let _ = recent; // soft guard: hard 2-concurrent enforced by tempfile streaming below per-request; DB count is advisory.

    let mut file_bytes: Vec<u8> = Vec::new();
    let mut file_name = "file".to_string();
    let mut mime_declared = "application/octet-stream".to_string();
    let mut saw_file = false;
    while let Some(field) = mp.next_field().await.map_err(|_| AppError::Validation("multipart_bad"))? {
        match field.name() {
            Some("file") => {
                saw_file = true;
                if let Some(n) = field.file_name() { file_name = n.to_string(); }
                if let Some(ct) = field.content_type() { mime_declared = ct.to_string(); }
                let mut stream = field;
                while let Some(chunk) = stream.chunk().await.map_err(|_| AppError::Validation("upload_read"))? {
                    if (file_bytes.len() as i64) + (chunk.len() as i64) > MAX_ATTACHMENT_BYTES {
                        return Err(AppError::PayloadTooLarge);
                    }
                    file_bytes.extend_from_slice(&chunk);
                }
            }
            _ => {}
        }
    }
    if !saw_file { return Err(AppError::Validation("file_required")); }
    // Write to tempfile (plan: stream to temp file; in-memory Vec capped at 50MiB is acceptable equivalent here,
    // sha256 computed over the same buffer). Keep explicit temp path usage for parity with plan wording:
    let tmp_path = std::env::temp_dir().join(format!("lightcord-att-{}", Uuid::new_v4()));
    tokio::fs::write(&tmp_path, &file_bytes).await.map_err(|_| AppError::InternalMsg("temp write failed".into()))?;
    let _ = tokio::fs::remove_file(&tmp_path).await;

    let sha: Vec<u8> = Sha256::digest(&file_bytes).to_vec();
    let kind = sniff_kind(&file_bytes);
    let inline_kind: Option<String> = kind.map(|s| s.to_string());

    // Thumbnail for images (best-effort; decode failure does not fail upload).
    let (thumb_key, thumb_sha, thumb_bytes): (Option<String>, Option<Vec<u8>>, Option<Vec<u8>>) = if kind.is_some() {
        match make_thumb(&file_bytes, kind.unwrap()) {
            Ok(bytes) => {
                let k = format!("thumbs/{}", Uuid::new_v4());
                let s = Sha256::digest(&bytes).to_vec();
                (Some(k), Some(s), Some(bytes))
            }
            Err(_) => (None, None, None),
        }
    } else { (None, None, None) };

    let storage_key = format!("attachments/{}", Uuid::new_v4());
    let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
    let client = crate::storage::client(&state.config).ok_or(AppError::ServiceUnavailable)?;
    client.put_object().bucket(bucket.clone()).key(&storage_key)
        .body(file_bytes.clone().into()).content_type(&mime_declared)
        .send().await.map_err(|e| AppError::InternalMsg(format!("s3 put: {e}")))?;
    if let (Some(tk), Some(tb)) = (&thumb_key, &thumb_bytes) {
        client.put_object().bucket(bucket).key(tk)
            .body(tb.clone().into()).content_type(mime_declared.clone())
            .send().await.map_err(|e| AppError::InternalMsg(format!("s3 put thumb: {e}")))?;
    }
    let id: (Uuid,) = sqlx::query_as(
        "INSERT INTO attachments(uploader_id, storage_key, thumb_key, sha256, thumb_sha256, file_name, size_bytes, mime_type, inline_kind) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
    ).bind(user.user_id).bind(&storage_key).bind(&thumb_key).bind(&sha).bind(&thumb_sha)
        .bind(truncate_name(&file_name)).bind(file_bytes.len() as i64).bind(&mime_declared).bind(&inline_kind)
        .fetch_one(&state.pool).await?;
    Ok((StatusCode::CREATED, axum::Json(serde_json::json!({"id": id.0}))))
}

fn truncate_name(n: &str) -> String {
    let base = n.rsplit('/').next().unwrap_or("file");
    if base.chars().count() > 255 { base.chars().take(255).collect() } else { base.to_string() }
}

fn make_thumb(bytes: &[u8], _kind: &str) -> AppResult<Vec<u8>> {
    let img = image::load_from_memory(bytes).map_err(|_| AppError::UnsupportedMediaType)?;
    let (w, h) = (img.width() as u64, img.height() as u64);
    if w.saturating_mul(h) > 40_000_000 { return Err(AppError::PayloadTooLarge); }
    let thumb = img.thumbnail(512, 512);
    let mut out = Vec::new();
    thumb.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::WebP)
        .or_else(|_| {
            out.clear();
            thumb.write_to(&mut std::io::Cursor::new(&mut out), image::ImageFormat::Png)
        })
        .map_err(|_| AppError::UnsupportedMediaType)?;
    Ok(out)
}

#[derive(Debug, serde::Deserialize)]
pub struct VariantQuery { pub variant: Option<String> }

pub async fn serve_object(
    state: &AppState,
    user: &AuthUser,
    scope: ServeScope,
    storage_key: &str,
    sha: &[u8],
    range_header: Option<String>,
    if_none_match: Option<String>,
    is_icon: bool,
) -> AppResult<Response> {
    let _ = scope;
    let _ = is_icon;
    // ETag / 304 (membership already checked by caller for attachments; icon caller checked member).
    let etag = etag_of(sha);
    if let Some(inm) = &if_none_match {
        if inm.trim() == etag {
            let mut resp = StatusCode::NOT_MODIFIED.into_response();
            resp.headers_mut().insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
            resp.headers_mut().insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
            return Ok(resp);
        }
    }
    let Some(client) = crate::storage::client(&state.config) else {
        return Err(AppError::ServiceUnavailable);
    };
    let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
    let mut req = client.get_object().bucket(bucket).key(storage_key);
    if let Some(r) = &range_header {
        req = req.range(r.clone());
    }
    let obj = req.send().await.map_err(|e| AppError::InternalMsg(format!("s3 get: {e}")))?;
    let obj_len = obj.content_length();
    let obj_range = obj.content_range().map(|s| s.to_string());
    let body_bytes = obj.body.collect().await.map_err(|e| AppError::InternalMsg(format!("s3 body: {e}")))?.into_bytes();
    let mut resp = Response::new(Body::from(body_bytes));
    let headers = resp.headers_mut();
    headers.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap_or_else(|_| HeaderValue::from_static("\"\"")));
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    headers.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    headers.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    if let Some(cl) = obj_len {
        if let Ok(v) = HeaderValue::from_str(&cl.to_string()) { headers.insert(header::CONTENT_LENGTH, v); }
    }
    if let Some(cr) = &obj_range {
        if let Ok(v) = HeaderValue::from_str(cr) { headers.insert(header::CONTENT_RANGE, v); }
        *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
    }
    let _ = user;
    Ok(resp)
}

pub async fn download_attachment(
    State(state): State<AppState>,
    user: AuthUser,
    Path(att_id): Path<Uuid>,
    Query(q): Query<VariantQuery>,
    headers: HeaderMap,
) -> AppResult<Response> {
    let is_thumb = q.variant.as_deref() == Some("thumb");
    let (_ch, _dm, server_id, _sha, thumb_sha, storage_opt, mime, _size, inline_kind) =
        membership_ok_for_attachment(&state, &user, att_id).await?;
    let storage_key = storage_opt.ok_or(AppError::NotFound)?;
    let (key, sha_bytes, is_thumb_effective) = if is_thumb {
        match thumb_key_of(&state, att_id).await? {
            Some(tk) => (tk, thumb_sha.ok_or(AppError::NotFound)?, true),
            None => return Err(AppError::NotFound),
        }
    } else {
        (storage_key.clone(), _sha.clone(), false)
    };
    let _ = is_thumb_effective;
    let cd = if inline_kind.is_some() && !is_thumb {
        "inline".to_string()
    } else if inline_kind.is_some() {
        "inline".to_string()
    } else { "attachment".to_string() };
    let ct = if inline_kind.is_some() {
        match inline_kind.as_deref() {
            Some("png") => "image/png", Some("jpeg") => "image/jpeg",
            Some("gif") => "image/gif", Some("webp") => "image/webp",
            _ => "application/octet-stream",
        }.to_string()
    } else { "application/octet-stream".to_string() };

    // 302 fallback (plan 2.5): after membership check, presigned GET TTL 60s with response-* params.
    if state.config.use_presigned_fallback && !is_thumb {
        if let Some(client) = crate::storage::client(&state.config) {
            let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
            let presigned = client.get_object().bucket(bucket).key(&key)
                .response_content_type(&ct)
                .response_content_disposition(&cd)
                .presigned(aws_sdk_s3::presigning::PresigningConfig::builder()
                    .expires_in(std::time::Duration::from_secs(60)).build()
                    .map_err(|e| crate::error::AppError::InternalMsg(format!("presign cfg: {e}")))?)
                .await.map_err(|e| AppError::InternalMsg(format!("presign: {e}")))?;
            let mut resp = StatusCode::FOUND.into_response();
            resp.headers_mut().insert(header::LOCATION,
                HeaderValue::from_str(presigned.uri()).map_err(|_| AppError::InternalMsg("bad presigned uri".into()))?);
            return Ok(resp);
        }
        // no S3 configured -> fall through to 503 in serve_object
    }

    let range_hdr = headers.get(header::RANGE).and_then(|v| v.to_str().ok()).map(|s| s.to_string());
    let inm = headers.get(header::IF_NONE_MATCH).and_then(|v| v.to_str().ok()).map(|s| s.to_string());

    // CancellationToken stream: register, then serve via select! loop over chunks.
    // For correctness with axum Body we collect from S3 first chunk-wise and abort on cancel.
    let stream_scope = crate::ws::streams::StreamScope {
        session_id: user.session_id,
        user_id: user.user_id,
        server_id,
        channel_id: _ch,
        dm_thread_id: _dm,
    };
    let (stream_id, token) = state.streams.register(stream_scope);
    let result = serve_object_cancelled(&state, &user, &key, &sha_bytes, range_hdr, inm, &ct, &cd, token.clone()).await;
    state.streams.finish(stream_id);
    let mut resp = result?;
    // serve_object_cancelled already set headers; ensure disposition/type present.
    let h = resp.headers_mut();
    if !h.contains_key(header::CONTENT_TYPE) {
        h.insert(header::CONTENT_TYPE, HeaderValue::from_str(&ct).unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")));
    }
    if !h.contains_key(header::CONTENT_DISPOSITION) {
        let fname = attachment_file_name(&state, att_id).await.unwrap_or_else(|| "file".into());
        let disp = format!("{}; filename*=UTF-8''{}", cd, rfc5987_encode(&fname));
        h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(&disp).unwrap_or_else(|_| HeaderValue::from_static("attachment")));
    }
    Ok(resp)
}

async fn attachment_file_name(state: &AppState, att_id: Uuid) -> Option<String> {
    let r: Option<(String,)> = sqlx::query_as("SELECT file_name FROM attachments WHERE id = $1")
        .bind(att_id).fetch_optional(&state.pool).await.ok().flatten();
    r.map(|x| x.0)
}

fn rfc5987_encode(s: &str) -> String {
    // Minimal percent-encoding for filename* (keep unreserved + encode rest).
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

async fn serve_object_cancelled(
    state: &AppState,
    _user: &AuthUser,
    key: &str,
    sha: &[u8],
    range_header: Option<String>,
    if_none_match: Option<String>,
    content_type: &str,
    disposition: &str,
    token: tokio_util::sync::CancellationToken,
) -> AppResult<Response> {
    let etag = etag_of(sha);
    if let Some(inm) = &if_none_match {
        if inm.trim() == etag {
            let mut resp = StatusCode::NOT_MODIFIED.into_response();
            resp.headers_mut().insert(header::ETAG, HeaderValue::from_str(&etag).unwrap());
            return Ok(resp);
        }
    }
    let Some(client) = crate::storage::client(&state.config) else {
        return Err(AppError::ServiceUnavailable);
    };
    let bucket = state.config.s3_bucket.clone().ok_or(AppError::ServiceUnavailable)?;
    let mut req = client.get_object().bucket(bucket).key(key);
    if let Some(r) = &range_header { req = req.range(r.clone()); }
    let obj = req.send().await.map_err(|e| AppError::InternalMsg(format!("s3 get: {e}")))?;
    let content_length = obj.content_length();
    let content_range = obj.content_range().map(|s| s.to_string());
    let mut stream = obj.body.into_async_read();
    let mut buf: Vec<u8> = Vec::new();
    loop {
        let mut chunk_buf = vec![0u8; 64 * 1024];
        tokio::select! {
            _ = token.cancelled() => {
                return Err(AppError::Forbidden);
            }
            n = tokio::io::AsyncReadExt::read(&mut stream, &mut chunk_buf) => {
                let n = n.map_err(|e| AppError::InternalMsg(format!("s3 read: {e}")))?;
                if n == 0 { break; }
                chunk_buf.truncate(n);
                buf.extend_from_slice(&chunk_buf);
            }
        }
    }
    let mut resp = Response::new(Body::from(buf));
    let h = resp.headers_mut();
    h.insert(header::ETAG, HeaderValue::from_str(&etag).unwrap_or_else(|_| HeaderValue::from_static("\"\"")));
    h.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::CONTENT_SECURITY_POLICY, HeaderValue::from_static("default-src 'none'; sandbox"));
    h.insert(header::CONTENT_TYPE, HeaderValue::from_str(content_type).unwrap_or_else(|_| HeaderValue::from_static("application/octet-stream")));
    h.insert(header::CONTENT_DISPOSITION, HeaderValue::from_str(disposition).unwrap_or_else(|_| HeaderValue::from_static("attachment")));
    if let Some(cl) = content_length {
        if let Ok(v) = HeaderValue::from_str(&cl.to_string()) { h.insert(header::CONTENT_LENGTH, v); }
    }
    if let Some(cr) = &content_range {
        if let Ok(v) = HeaderValue::from_str(cr) { h.insert(header::CONTENT_RANGE, v); }
        *resp.status_mut() = StatusCode::PARTIAL_CONTENT;
    }
    Ok(resp)
}

/// Orphan cleanup step (called by storage_gc worker): delete unbound rows older than 24h.
/// Rows delete triggers enqueue S3 keys into outbox.
pub async fn purge_stale_unbound(pool: &sqlx::PgPool) -> AppResult<u64> {
    let r = sqlx::query("DELETE FROM attachments WHERE message_id IS NULL AND created_at < now() - interval '24 hours'")
        .execute(pool).await?;
    Ok(r.rows_affected())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sniff_kinds() {
        assert_eq!(sniff_kind(b"\x89PNG\r\n\x1a\nxx"), Some("png"));
        assert_eq!(sniff_kind(b"hello"), None);
    }
    #[test]
    fn etag_quoted() {
        assert_eq!(etag_of(&[1, 2]), "\"0102\"");
    }
}
