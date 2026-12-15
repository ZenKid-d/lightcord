//! Background expiry jobs (plan 4.11):
//! - hourly: pending older than 30 days → expired (decided_at = now)
//! - hourly: zero password_hash where decided_at + 30 days passed (rejected/expired)
//! - daily: delete sessions expired more than 7 days ago

use chrono::Utc;
use sqlx::PgPool;

pub async fn expire_pending(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let r = sqlx::query(
        "UPDATE registration_applications SET status='expired', decided_at=now() \
         WHERE status='pending' AND created_at < now() - interval '30 days'",
    )
    .execute(pool).await?;
    Ok(r.rows_affected())
}

pub async fn zero_old_hashes(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let r = sqlx::query(
        "UPDATE registration_applications SET password_hash=NULL \
         WHERE status IN ('rejected','expired') AND decided_at IS NOT NULL \
           AND decided_at < now() - interval '30 days' AND password_hash IS NOT NULL",
    )
    .execute(pool).await?;
    Ok(r.rows_affected())
}

pub async fn purge_old_sessions(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let r = sqlx::query("DELETE FROM sessions WHERE expires_at < now() - interval '7 days'")
        .execute(pool).await?;
    Ok(r.rows_affected())
}

pub fn spawn_expiry_jobs(pool: PgPool) {
    let pool2 = pool.clone();
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(3600));
        tick.tick().await; // first tick immediate-ish; keep simple
        loop {
            tick.tick().await;
            let _ = expire_pending(&pool).await;
            let _ = zero_old_hashes(&pool).await;
            tracing::info!(at = %Utc::now(), "expiry jobs ran");
        }
    });
    tokio::spawn(async move {
        let mut tick = tokio::time::interval(std::time::Duration::from_secs(24 * 3600));
        tick.tick().await;
        loop {
            tick.tick().await;
            let _ = purge_old_sessions(&pool2).await;
        }
    });
}
