//! search — Postgres FTS russian||simple with membership filter (plan D1, AC-17).

use crate::auth::extractor::AuthUser;
use crate::error::{AppError, AppResult};
use crate::messages::{load_message_dto_pub, MsgRowPub};
use crate::AppState;
use axum::{extract::{Query, State}, Json};
use serde::Deserialize;
use uuid::Uuid;

#[derive(Debug, Deserialize)]
pub struct SearchQuery {
    pub q: String,
    pub scope: Option<String>,
    pub limit: Option<i64>,
}

/// Pure query builder (unit-tested): returns the tsquery expression string.
/// Uses websearch_to_tsquery for both configs; caller binds user input as $1.
pub fn tsquery_expr() -> &'static str {
    "websearch_to_tsquery('russian', $1) || websearch_to_tsquery('simple', $1)"
}

pub async fn search_messages(
    State(state): State<AppState>,
    user: AuthUser,
    Query(q): Query<SearchQuery>,
) -> AppResult<Json<Vec<serde_json::Value>>> {
    let query = q.q.trim();
    if query.len() < 2 { return Err(AppError::Validation("q_too_short")); }
    let limit = q.limit.unwrap_or(30).clamp(1, 100);
    let (server_scope, dm_scope): (Option<Uuid>, Option<Uuid>) = match q.scope.as_deref() {
        None => (None, None),
        Some(s) if s.starts_with("server:") => {
            let id = Uuid::parse_str(&s["server:".len()..]).map_err(|_| AppError::Validation("scope_invalid"))?;
            // Non-member of scoped server -> 404 (matrix).
            let _ = crate::servers::helpers::require_member(&state.pool, &user, id).await?;
            (Some(id), None)
        }
        Some(s) if s.starts_with("dm:") => {
            let id = Uuid::parse_str(&s["dm:".len()..]).map_err(|_| AppError::Validation("scope_invalid"))?;
            crate::dm::require_dm_participant(&state.pool, &user, id).await?;
            (None, Some(id))
        }
        Some(_) => return Err(AppError::Validation("scope_invalid")),
    };
    let rows: Vec<MsgRowPub> = sqlx::query_as(&format!(
        "SELECT m.id, m.channel_id, m.dm_thread_id, m.author_id, u.nickname::text, m.content, m.created_at, m.edited_at \
         FROM messages m JOIN users u ON u.id = m.author_id \
         WHERE m.content_tsv @@ ({}) \
           AND ( \
             (m.channel_id IS NOT NULL AND EXISTS (SELECT 1 FROM channels ch JOIN server_members sm ON sm.server_id = ch.server_id WHERE ch.id = m.channel_id AND sm.user_id = $2)) \
             OR (m.dm_thread_id IS NOT NULL AND EXISTS (SELECT 1 FROM dm_threads d WHERE d.id = m.dm_thread_id AND (d.user_low = $2 OR d.user_high = $2))) \
           ) \
           AND ($3::uuid IS NULL OR EXISTS (SELECT 1 FROM channels ch WHERE ch.id = m.channel_id AND ch.server_id = $3)) \
           AND ($4::uuid IS NULL OR m.dm_thread_id = $4) \
         ORDER BY m.created_at DESC LIMIT $5",
        tsquery_expr()
    ))
    .bind(query).bind(user.user_id).bind(server_scope).bind(dm_scope).bind(limit)
    .fetch_all(&state.pool).await?;
    let mut out = Vec::new();
    for r in rows {
        let dto = load_message_dto_pub(&state, user.user_id, r).await?;
        let mut v = serde_json::to_value(&dto).map_err(|e| AppError::InternalMsg(e.to_string()))?;
        if let Some(obj) = v.as_object_mut() {
            if let Some(ch) = dto.channel_id {
                let cname: Option<(String,)> = sqlx::query_as("SELECT name FROM channels WHERE id = $1")
                    .bind(ch).fetch_optional(&state.pool).await.ok().flatten();
                if let Some((n,)) = cname { obj.insert("channel_name".into(), serde_json::json!(n)); }
            }
        }
        out.push(v);
    }
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tsquery_uses_both_configs_parameterized() {
        let e = tsquery_expr();
        assert!(e.contains("websearch_to_tsquery('russian', $1)"));
        assert!(e.contains("websearch_to_tsquery('simple', $1)"));
        assert!(!e.contains("ILIKE"));
    }
}
