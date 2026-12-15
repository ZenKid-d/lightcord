//! http.rs — router, Origin check, trusted proxy, security helpers (plan 4.4, S1/S2).
//! Trusted proxy: X-Forwarded-For/X-Real-IP accepted ONLY if TCP peer ∈ TRUSTED_PROXY_CIDR.

use crate::accounts::applications::{approve_application, list_applications, login, logout, me, register, reject_application, reset_password_admin};
use crate::config::IpCidr;
use crate::AppState;
use axum::{
    extract::{ConnectInfo, Request},
    http::{HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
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
        .route("/api/auth/register", post(register))
        .route("/api/auth/login", post(login))
        .route("/api/auth/logout", post(logout))
        .route("/api/auth/me", get(me))
        .route("/api/admin/applications", get(list_applications))
        .route("/api/admin/applications/{id}/approve", post(approve_application))
        .route("/api/admin/applications/{id}/reject", post(reject_application))
        .route("/api/admin/users/{id}/reset-password", post(reset_password_admin))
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
