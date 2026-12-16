//! storage_gc — outbox worker (60s, batch 100, delete ALL versions, exact-key filter)
//! + daily sweep of 4 prefixes + stale unbound purge (plan 4.7, PM-5).

use crate::AppState;
use std::time::Duration;

pub async fn run_once(state: &AppState) -> anyhow::Result<usize> {
    let mut total = 0usize;
    // 1) Outbox drain.
    total += drain_outbox(state).await.unwrap_or(0);
    // 2) Stale unbound attachments -> rows delete triggers enqueue (next loop drains).
    let _ = crate::attachments::purge_stale_unbound(&state.pool).await;
    Ok(total)
}

async fn drain_outbox(state: &AppState) -> anyhow::Result<usize> {
    let Some(client) = crate::storage::client(&state.config) else { return Ok(0) };
    let Some(bucket) = state.config.s3_bucket.clone() else { return Ok(0) };
    let rows: Vec<(i64, String, i32)> = sqlx::query_as(
        "SELECT id, storage_key, attempts FROM s3_deletions WHERE done_at IS NULL ORDER BY id ASC LIMIT 100",
    ).fetch_all(&state.pool).await?;
    let mut done = 0usize;
    for (id, key, attempts) in rows {
        match delete_all_versions(&client, &bucket, &key).await {
            Ok(()) => {
                sqlx::query("UPDATE s3_deletions SET done_at = now() WHERE id = $1")
                    .bind(id).execute(&state.pool).await.ok();
                done += 1;
            }
            Err(e) => {
                tracing::warn!(id, key = %key, attempts, "s3_deletions worker failed");
                sqlx::query("UPDATE s3_deletions SET attempts = attempts + 1 WHERE id = $1")
                    .bind(id).execute(&state.pool).await.ok();
            }
        }
    }
    Ok(done)
}

pub async fn delete_all_versions(
    client: &aws_sdk_s3::Client,
    bucket: &str,
    key: &str,
) -> anyhow::Result<()> {
    let listed = client.list_object_versions().bucket(bucket).prefix(key).send().await
        .map_err(|e| anyhow::anyhow!("ListObjectVersions: {e}"))?;
    let mut any = false;
    for v in listed.versions() {
        if v.key() != Some(key) { continue; } // exact-key filter (prefix returns neighbours)
        if let Some(vid) = v.version_id() {
            client.delete_object().bucket(bucket).key(key).version_id(vid).send().await
                .map_err(|e| anyhow::anyhow!("DeleteObject version: {e}"))?;
            any = true;
        }
    }
    for m in listed.delete_markers() {
        if m.key() != Some(key) { continue; }
        if let Some(vid) = m.version_id() {
            client.delete_object().bucket(bucket).key(key).version_id(vid).send().await
                .map_err(|e| anyhow::anyhow!("DeleteObject marker: {e}"))?;
            any = true;
        }
    }
    if !any {
        // No versioned objects (bucket versioning off / never versioned): plain delete.
        client.delete_object().bucket(bucket).key(key).send().await
            .map_err(|e| anyhow::anyhow!("DeleteObject: {e}"))?;
    }
    Ok(())
}

pub async fn sweep_once(state: &AppState) -> anyhow::Result<usize> {
    // Daily sweep: objects in prefixes without DB rows older than 24h are deleted
    // (all versions). DB-known keys collected from attachments/users/servers.
    let Some(client) = crate::storage::client(&state.config) else { return Ok(0) };
    let Some(bucket) = state.config.s3_bucket.clone() else { return Ok(0) };
    let mut removed = 0usize;
    for prefix in ["attachments/", "thumbs/", "avatars/", "icons/"] {
        let mut token: Option<String> = None;
        loop {
            let mut req = client.list_objects_v2().bucket(&bucket).prefix(prefix).max_keys(1000);
            if let Some(t) = &token { req = req.continuation_token(t.clone()); }
            let page = req.send().await.map_err(|e| anyhow::anyhow!("ListObjectsV2: {e}"))?;
            for obj in page.contents() {
                let Some(key) = obj.key() else { continue };
                let known = db_owns_key(state, key).await;
                if !known {
                    // Only delete orphans older than 24h by LastModified when available.
                    let old_enough = match obj.last_modified() {
                        Some(ts) => {
                            let unix = ts.secs();
                            unix < (chrono::Utc::now().timestamp() - 24 * 3600)
                        }
                        None => false,
                    };
                    if old_enough {
                        let _ = delete_all_versions(&client, &bucket, key).await;
                        removed += 1;
                    }
                }
            }
            if page.is_truncated() == Some(true) {
                token = page.next_continuation_token().map(|s| s.to_string());
                if token.is_none() { break; }
            } else { break; }
        }
    }
    // Missing-object metric source for observability:
    let missing: i64 = sqlx::query_scalar(
        "SELECT count(*) FROM attachments a WHERE NOT EXISTS (SELECT 1 FROM s3_deletions d WHERE d.storage_key = a.storage_key AND d.done_at IS NOT NULL)",
    ).fetch_one(&state.pool).await.unwrap_or(0);
    let _ = missing; // logged by caller if desired; kept cheap (no S3 HEAD per row in sweep)
    Ok(removed)
}

async fn db_owns_key(state: &AppState, key: &str) -> bool {
    let att: Option<(bool,)> = sqlx::query_as(
        "SELECT EXISTS(SELECT 1 FROM attachments WHERE storage_key = $1 OR thumb_key = $1)",
    ).bind(key).fetch_optional(&state.pool).await.ok().flatten();
    if att.is_some() { return true; }
    let av: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM users WHERE avatar_key = $1)")
        .bind(key).fetch_optional(&state.pool).await.ok().flatten();
    if av.is_some() { return true; }
    let ic: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM servers WHERE icon_key = $1)")
        .bind(key).fetch_optional(&state.pool).await.ok().flatten();
    ic.is_some()
}

pub fn spawn_storage_gc(state: AppState) {
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(Duration::from_secs(60));
        tick.tick().await;
        let mut sweep_tick = tokio::time::interval(Duration::from_secs(24 * 3600));
        sweep_tick.tick().await;
        loop {
            tokio::select! {
                _ = tick.tick() => {
                    let _ = run_once(&state).await;
                }
                _ = sweep_tick.tick() => {
                    let _ = sweep_once(&state).await;
                }
            }
        }
    });
}
