//! cli.rs — operational CLI (plan 4.11, N-A16 one password rule).
//! Passwords: TTY without echo, or --password-stdin for scripts. NEVER argv.

use crate::error::AppResult;
use clap::{Parser, Subcommand};
use colored::Colorize;
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Debug, Parser)]
#[command(name = "lightcord", about = "LightCord server & ops CLI")]
pub struct Cli {
    #[command(subcommand)]
    pub command: Option<Commands>,
}

#[derive(Debug, Subcommand)]
pub enum Commands {
    /// Start HTTP/WS server.
    Serve,
    CreateOwner {
        #[arg(long)]
        nickname: String,
        #[arg(long)]
        email: String,
    },
    ResetPassword {
        #[arg(long)]
        nickname: String,
        /// Read password from stdin (for scripts). Default: TTY without echo.
        #[arg(long)]
        password_stdin: bool,
    },
    ListApplications,
    Approve {
        #[arg(long)]
        id: Uuid,
    },
    Reject {
        #[arg(long)]
        id: Uuid,
    },
    /// pg_dump snapshot → age encrypt → S3 multipart. Implemented in backup.rs (S6).
    Backup,
    BackupStatus,
}

pub fn read_password_tty(prompt: &str) -> std::io::Result<String> {
    // rpassword reads from TTY without echo on unix; stdin fallback handled by caller flag.
    rpassword::prompt_password(format!("{prompt}: "))
}

pub fn read_password_stdin() -> std::io::Result<String> {
    use std::io::Read;
    let mut s = String::new();
    std::io::stdin().read_to_string(&mut s)?;
    Ok(s.trim_end_matches(['\n', '\r']).to_string())
}

pub async fn create_owner(pool: &PgPool, nickname: &str, email: &str, password: &str) -> AppResult<Uuid> {
    crate::accounts::validation::valid_nickname(nickname)
        .then_some(())
        .ok_or(crate::error::AppError::Validation("nickname_invalid"))?;
    if !crate::accounts::validation::valid_email(email) {
        return Err(crate::error::AppError::Validation("email_invalid"));
    }
    crate::auth::password::validate_password(password)
        .map_err(|_| crate::error::AppError::Validation("password_invalid"))?;
    let hash = crate::auth::password::hash_password(password)
        .map_err(|_| crate::error::AppError::InternalMsg("hash failed".into()))?;
    // One instance owner only (partial unique index). Second call fails with Conflict.
    let existing: Option<(bool,)> = sqlx::query_as("SELECT EXISTS(SELECT 1 FROM users WHERE is_instance_owner)")
        .fetch_optional(pool).await?;
    if existing.is_some() {
        return Err(crate::error::AppError::Conflict("instance_owner_exists"));
    }
    let mut tx = pool.begin().await?;
    let row: (Uuid,) = sqlx::query_as(
        "INSERT INTO users(nickname, email, password_hash, is_instance_owner) \
         VALUES ($1::citext, $2::citext, $3, true) RETURNING id",
    )
    .bind(nickname).bind(email).bind(&hash)
    .fetch_one(&mut *tx).await
    .map_err(|e| match e {
        sqlx::Error::Database(ref db) if db.constraint().map(|c| c.contains("one_instance_owner")).unwrap_or(false) => {
            crate::error::AppError::Conflict("instance_owner_exists")
        }
        other => crate::error::AppError::Internal(other),
    })?;
    let uid = row.0;
    sqlx::query(
        "INSERT INTO notification_settings(user_id, level, push_enabled, admin_application_push) \
         VALUES ($1, 'dm_mentions', true, false) ON CONFLICT (user_id) DO NOTHING",
    )
    .bind(uid).execute(&mut *tx).await?;
    tx.commit().await?;
    println!("{} created owner {} ({})", "OK".green(), nickname, uid);
    Ok(uid)
}

pub async fn reset_password_by_nickname(pool: &PgPool, nickname: &str, new_password: &str) -> AppResult<()> {
    crate::auth::password::validate_password(new_password)
        .map_err(|_| crate::error::AppError::Validation("password_invalid"))?;
    let hash = crate::auth::password::hash_password(new_password)
        .map_err(|_| crate::error::AppError::InternalMsg("hash failed".into()))?;
    let mut tx = pool.begin().await?;
    let r = sqlx::query("UPDATE users SET password_hash = $1 WHERE nickname = $2::citext")
        .bind(&hash).bind(nickname).execute(&mut *tx).await?;
    if r.rows_affected() == 0 {
        return Err(crate::error::AppError::NotFound);
    }
    // Sessions die -> push subs cascade; delete subs explicitly before sessions for clarity.
    sqlx::query("DELETE FROM push_subscriptions WHERE user_id IN (SELECT id FROM users WHERE nickname = $1::citext)")
        .bind(nickname).execute(&mut *tx).await?;
    sqlx::query("DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE nickname = $1::citext)")
        .bind(nickname).execute(&mut *tx).await?;
    tx.commit().await?;
    // Live WS sockets are closed by heartbeat ≤25s (separate process cannot signal hub) — plan 4.9.
    println!("{} password reset for {} (live sockets close ≤25s via heartbeat)", "OK".green(), nickname);
    Ok(())
}

pub async fn list_applications_cli(pool: &PgPool) -> AppResult<()> {
    let rows: Vec<(Uuid, String, String, String, chrono::DateTime<chrono::Utc>)> = sqlx::query_as(
        "SELECT id, nickname::text, email::text, status, created_at FROM registration_applications ORDER BY created_at DESC LIMIT 100",
    )
    .fetch_all(pool).await?;
    for (id, nick, email, status, created) in rows {
        println!("{id}  {status:<9} {nick} <{email}> {created}");
    }
    Ok(())
}

pub async fn decide_cli(pool: &PgPool, actor: Uuid, app_id: Uuid, approve: bool) -> AppResult<()> {
    // Reuse HTTP decide logic shape (tx + audit) without HTTP layer.
    let mut tx = pool.begin().await?;
    let row: Option<(String, String, Option<String>, String)> = sqlx::query_as(
        "SELECT nickname::text, email::text, password_hash, status FROM registration_applications WHERE id=$1 FOR UPDATE",
    ).bind(app_id).fetch_optional(&mut *tx).await?;
    let (nickname, email, hash_opt, status) = row.ok_or(crate::error::AppError::NotFound)?;
    if status != "pending" { return Err(crate::error::AppError::Conflict("application_not_pending")); }
    if approve {
        let hash = hash_opt.ok_or_else(|| crate::error::AppError::InternalMsg("missing hash".into()))?;
        sqlx::query("INSERT INTO users(nickname,email,password_hash,is_instance_owner) VALUES ($1::citext,$2::citext,$3,false)")
            .bind(&nickname).bind(&email).bind(&hash).execute(&mut *tx).await?;
        sqlx::query("UPDATE registration_applications SET status='approved', decided_at=now(), decided_by=$1, password_hash=NULL WHERE id=$2")
            .bind(actor).bind(app_id).execute(&mut *tx).await?;
        crate::accounts::applications::audit(&mut tx, actor, "application.approve", "registration_application", &app_id.to_string()).await?;
    } else {
        sqlx::query("UPDATE registration_applications SET status='rejected', decided_at=now(), decided_by=$1 WHERE id=$2")
            .bind(actor).bind(app_id).execute(&mut *tx).await?;
        crate::accounts::applications::audit(&mut tx, actor, "application.reject", "registration_application", &app_id.to_string()).await?;
    }
    tx.commit().await?;
    Ok(())
}
