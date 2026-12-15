//! http.rs — router, Origin check, trusted proxy, security helpers (plan 4.4, S1/S2).
//! Trusted proxy: X-Forwarded-For/X-Real-IP accepted ONLY if TCP peer ∈ TRUSTED_PROXY_CIDR.

use crate::accounts::applications::{approve_application, list_applications, login, logout, me, register, reject_application, reset_password_admin};
// S3/S4 routes (delete/patch/put imported with axum routing above)
use crate::servers::{bans, channels, invites, members, ownership};
use crate::messages::{create_channel_message, create_dm_message, delete_message, delete_reaction, edit_message, list_channel_messages, list_dm_messages, mark_read, my_unread, put_reaction};
use crate::messages::search::search_messages;
use crate::config::IpCidr;
use crate::AppState;
use axum::{
    extract::{ConnectInfo, Request},
    http::{HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use serde_json::json;
use std::net::{IpAddr, SocketAddr};

pub fn client_ip(state: &AppState, headers: &HeaderMap, peer: Option<SocketAddr>) -> IpAddr {
    let peer_ip = peer.map(|p| p.ip()).unwrap_or(IpAddr::V4(std::net::Ipv4Addr::LOCALHOST));
    if let Some(cidr) = &state.config.trusted_proxy_cidr {
        if cidr.contains(peer_ip) {
            // X-Real-IP first (Caddy rewrites it), then first XFF hop.
            if let Some(v) = headers.get("x-real-ip").and_then(|h| h.to_str().ok()) {
                if let Ok(ip) = v.trim().parse::<IpAddr>() { return ip; }
            }
            if let Some(v) = headers.get("x-forwarded-for").and_then(|h| h.to_str().ok()) {
                if let Some(first) = v.split(',').next() {
                    if let Ok(ip) = first.trim().parse::<IpAddr>() { return ip; }
                }
            }
        }
    }
    peer_ip
}

pub fn is_trusted_proxy(state: &AppState, peer_ip: IpAddr) -> bool {
    match &state.config.trusted_proxy_cidr {
        Some(c) => {
            let _ = c;
            // reserved for tests/diagnostics; client_ip() above is the enforcement point
            let _: IpCidr = c.clone();
            matches!(peer_ip, IpAddr::V4(v4) if v4.is_private() || v4.is_loopback()) || matches!(peer_ip, IpAddr::V6(v6) if v6.is_unique_local() || v6.is_loopback())
        }
        None => false,
    }
}

pub fn is_secure_request(_state: &AppState, headers: &HeaderMap) -> bool {
    // Behind Caddy TLS termination the external scheme is https; X-Forwarded-Proto set by proxy.
    headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).map(|s| s.eq_ignore_ascii_case("https")).unwrap_or(false)
}

pub async fn healthz() -> StatusCode { StatusCode::OK }

pub async fn readyz(axum::extract::State(state): axum::extract::State<AppState>) -> Response {
    let db_ok = crate::db::ping(&state.pool).await;
    let s3_ok = state.config.s3_configured();
    if db_ok {
        (StatusCode::OK, Json(json!({"ok": true, "db": db_ok, "s3_configured": s3_ok}))).into_response()
    } else {
        (StatusCode::SERVICE_UNAVAILABLE, Json(json!({"ok": false, "db": false, "s3_configured": s3_ok}))).into_response()
    }
}

pub fn build_router() -> Router<AppState> {
    Router::new()
        .route("/healthz", get(healthz))
        .route("/readyz", get(readyz))
        // S2 auth/admin
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/me", get(me))
        .route("/api/admin/applications", get(list_applications))
        .route("/api/admin/applications/{id}/approve", post(approve_application))
        .route("/api/admin/applications/{id}/reject", post(reject_application))
        .route("/api/admin/users/{id}/reset-password", post(reset_password_admin))
        // S2 profile/avatar (frontend ProfilePage): PATCH /api/me, PUT avatar, GET avatar, user search
        .route("/api/me", patch(crate::accounts::profile::patch_me))
        .route("/api/me/avatar", put(crate::accounts::profile::put_avatar).get(crate::accounts::profile::get_avatar_me))
        .route("/api/users/{id}/avatar", get(crate::accounts::profile::get_avatar))
        .route("/api/users/search", get(crate::dm::search_users))
        // S3 servers
        .route("/api/servers", post(crate::servers::create_server).get(crate::servers::list_servers))
        .route("/api/servers/{id}", get(crate::servers::get_server).patch(crate::servers::update_server).delete(crate::servers::delete_server))
        .route("/api/servers/{id}/icon", get(crate::servers::get_icon))
        .route("/api/servers/{id}/invites", post(invites::create_invite))
        .route("/api/invites/preview", post(invites::preview_invite))
        .route("/api/invites/join", post(invites::join_invite))
        .route("/api/servers/{id}/members", get(members::list_members))
        .route("/api/servers/{id}/members/{userId}", patch(members::change_role).delete(members::kick_member))
        .route("/api/servers/{id}/leave", post(members::leave_server))
        .route("/api/servers/{id}/bans", post(bans::ban_member).get(bans::list_bans))
        .route("/api/servers/{id}/bans/{userId}", delete(bans::unban_member))
        .route("/api/servers/{id}/transfer-ownership", post(ownership::transfer_ownership))
        .route("/api/servers/{id}/channels", get(channels::list_channels).post(channels::create_channel))
        .route("/api/channels/{id}", patch(channels::rename_channel).delete(channels::delete_channel))
        // S4 messages / reactions / search
        .route("/api/channels/{id}/messages", get(list_channel_messages).post(create_channel_message))
        .route("/api/dms/{id}/messages", get(list_dm_messages).post(create_dm_message))
        .route("/api/messages/{id}", patch(edit_message).delete(delete_message))
        .route("/api/messages/{id}/reactions/{emoji}", put(put_reaction).delete(delete_reaction))
        .route("/api/search", get(search_messages))
        // S4 DM
        .route("/api/dms", get(crate::dm::list_dms).post(crate::dm::create_dm))
        // S4 attachments
        .route("/api/attachments", post(crate::attachments::upload_attachment))
        .route("/api/attachments/{id}", get(crate::attachments::download_attachment))
        // S4 push + settings + unread/read-states
        .route("/api/push/vapid-public-key", get(crate::push::vapid_public_key))
        .route("/api/push/subscriptions", post(crate::push::subscribe))
        .route("/api/push/subscriptions/{id}", delete(crate::push::unsubscribe))
        .route("/api/me/notification-settings", get(crate::push::get_settings).put(crate::push::put_settings))
        .route("/api/me/unread", get(my_unread))
        .route("/api/read-states", post(mark_read))
        // S5 voice
        .route("/api/voice/ice-config", get(crate::voice::ice::ice_config))
        .route("/ws", get(crate::ws::hub::ws_upgrade))
        .layer(axum::middleware::from_fn(origin_guard_same_origin))
}

async fn origin_guard_same_origin(req: Request, next: Next) -> Response {
    // Same-origin guard (plan 4.4): for mutating requests and WS upgrades, when Origin is
    // present its host must equal the Host header (Caddy terminates TLS at $DOMAIN; PUBLIC_ORIGIN
    // is enforced additionally by cookie SameSite=Lax). This is state-independent by design.
    let method = req.method().clone();
    let is_upgrade = req.headers().get("upgrade").map(|v| v.to_str().unwrap_or("").eq_ignore_ascii_case("websocket")).unwrap_or(false);
    let mutates = !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS);
    if mutates || is_upgrade {
        if let Some(origin) = req.headers().get("origin") {
            let o = origin.to_str().unwrap_or("");
            let host = req.headers().get("host").and_then(|h| h.to_str().ok()).unwrap_or("");
            let origin_host = o.split("://").nth(1).unwrap_or("");
            if origin_host.is_empty() || origin_host != host {
                return (StatusCode::FORBIDDEN, Json(json!({"code":"forbidden","message":"origin mismatch"}))).into_response();
            }
        }
    }
    next.run(req).await
}
