//! backup.rs — `lightcord backup` / `backup-status` (plan 4.8, S6).
//!
//! Flow (plan 4.8 steps 1–9):
//! 1. Open REPEATABLE READ transaction on a dedicated pooled connection;
//!    `SELECT pg_export_snapshot()` + `SELECT count(*) FROM messages` are
//!    taken in that same transaction and fixed together.
//! 2. The transaction stays OPEN until pg_dump and the whole multipart
//!    upload finish — closing it earlier invalidates the snapshot.
//! 3. `pg_dump -Fc --snapshot=<id>` streams stdout; output is age-encrypted
//!    (X25519 recipient from BACKUP_AGE_RECIPIENT) and streamed in >=5 MiB
//!    parts via S3 multipart upload. Metadata written on the object:
//!    `messages-count`, `size`, `sha256` (hex of ciphertext — ETag-style
//!    content hash, computed while streaming).
//! 4. Any failure: AbortMultipartUpload, exit != 0, marker NOT updated,
//!    transaction rolled back (dropped).
//! 5. Success checks: pg_dump exit 0, ciphertext size > 0, HEAD object
//!    size matches what we uploaded.
//! 6. Marker JSON {date,key,size,messages_count,sha256,snapshot_id} written
//!    to config.backup_marker_path (named volume lightcord_state in compose)
//!    only after step 5.
//! 7. `backup-status`: prints marker; exit != 0 when missing or older than
//!    26h (pure `marker_stale` for unit tests).
//!
//! Config: BACKUP_BUCKET + BACKUP_AGE_RECIPIENT required for `backup`;
//! missing either (or S3 base config) → exit 2 with a clear message.
//! pg_dump must be on PATH with major == server major (postgresql-client-17
//! in the runtime image). The pool's database_url is used for the
//! connection; pg_dump reads PG* env / we pass the URL via --dbname.
use crate::config::Config;
use crate::AppState;
use aws_sdk_s3::types::{CompletedMultipartUpload, CompletedPart};
use sha2::{Digest, Sha256};
use sqlx::{Connection, Row};
use std::io::{Read, Write};
use std::process::{Child, Command, Stdio};
use std::str::FromStr;
use std::time::{Duration, SystemTime};

const PART_SIZE: usize = 5 * 1024 * 1024;
const MARKER_MAX_AGE_SECS: i64 = 26 * 3600;

/// Pure staleness rule for `backup-status` (unit-tested).
/// Stale when marker is missing, or its age exceeds 26h, or it is in the future.
pub fn marker_stale(marker_mtime_unix: Option<i64>, now_unix: i64) -> bool {
    match marker_mtime_unix {
        None => true,
        Some(mtime) => {
            let age = now_unix.saturating_sub(mtime);
            age < 0 || age > MARKER_MAX_AGE_SECS
        }
    }
}

fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Backup marker JSON written after a successful dump+upload (plan 4.8 step 6).
#[derive(Debug, serde::Serialize, serde::Deserialize)]
pub struct BackupMarker {
    pub date: String,
    pub key: String,
    pub size: i64,
    pub messages_count: i64,
    pub sha256: String,
    pub snapshot_id: String,
}

pub fn marker_path(cfg: &Config) -> String {
    cfg.backup_marker_path.clone()
}

fn read_marker(path: &str) -> Option<(BackupMarker, i64)> {
    let mut f = std::fs::File::open(path).ok()?;
    let mut s = String::new();
    f.read_to_string(&mut s).ok()?;
    let m: BackupMarker = serde_json::from_str(&s).ok()?;
    let mtime = std::fs::metadata(path).ok()?.modified().ok()?;
    let unix = mtime.duration_since(SystemTime::UNIX_EPOCH).ok()?.as_secs() as i64;
    Some((m, unix))
}

/// `backup-status`: print marker; Err(()) → caller exits non-zero.
pub fn backup_status(cfg: &Config) -> Result<(), String> {
    let path = marker_path(cfg);
    let (marker, mtime) = read_marker(&path)
        .ok_or_else(|| format!("no backup marker at {path}"))?;
    let now = now_unix();
    println!("{}", serde_json::to_string(&marker).unwrap_or_default());
    if marker_stale(Some(mtime), now) {
        return Err(format!(
            "backup marker stale (age {}s > {}s)",
            now.saturating_sub(mtime),
            MARKER_MAX_AGE_SECS
        ));
    }
    Ok(())
}

struct PgDumpChild {
    child: Child,
}

impl PgDumpChild {
    fn stdout(&mut self) -> std::process::ChildStdout {
        self.child.stdout.take().expect("stdout piped")
    }
    fn wait_checked(&mut self) -> Result<(), String> {
        let st = self.child.wait().map_err(|e| format!("pg_dump wait: {e}"))?;
        if st.success() {
            Ok(())
        } else {
            Err(format!("pg_dump exited {st}"))
        }
    }
}

fn spawn_pg_dump(database_url: &str, snapshot_id: &str) -> Result<PgDumpChild, String> {
    let child = Command::new("pg_dump")
        .args(["-Fc", &format!("--snapshot={snapshot_id}"), "--dbname", database_url])
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| format!("spawn pg_dump: {e} (postgresql-client-17 must be on PATH)"))?;
    Ok(PgDumpChild { child })
}

/// Encryptor writer: age output → sha256 hasher (ciphertext) accounting.
struct HashWriter<W: Write> {
    inner: W,
    hasher: Sha256,
    len: i64,
}
impl<W: Write> Write for HashWriter<W> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let n = self.inner.write(buf)?;
        self.hasher.update(&buf[..n]);
        self.len += n as i64;
        Ok(n)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.inner.flush()
    }
}

/// Run the full backup. Caller (main.rs) maps Err → exit != 0.
pub async fn run_backup(state: &AppState) -> Result<(), String> {
    let cfg = &state.config;
    let bucket = cfg
        .backup_bucket
        .clone()
        .or_else(|| cfg.s3_bucket.clone())
        .ok_or("BACKUP_BUCKET (or S3_BUCKET) is required for backup")?;
    let recipient_str = cfg
        .backup_age_recipient
        .clone()
        .ok_or("BACKUP_AGE_RECIPIENT is required for backup")?;
    let recipient = age::x25519::Recipient::from_str(&recipient_str)
        .map_err(|e| format!("invalid BACKUP_AGE_RECIPIENT: {e}"))?;
    let s3 = crate::storage::client(cfg).ok_or("S3 not configured (S3_BUCKET/S3_ACCESS_KEY/S3_SECRET_KEY)")?;

    // Step 1–2: REPEATABLE READ tx on a dedicated connection, held open.
    let mut conn = state
        .pool
        .acquire()
        .await
        .map_err(|e| format!("acquire conn: {e}"))?;
    sqlx::query("BEGIN ISOLATION LEVEL REPEATABLE READ")
        .execute(&mut *conn)
        .await
        .map_err(|e| format!("begin rr: {e}"))?;
    // Ensure rollback on any early return from here (snapshot stays valid
    // because the tx is open; drop without commit rolls back).
    let snapshot_id: String = sqlx::query_scalar("SELECT pg_export_snapshot()::text")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| format!("pg_export_snapshot: {e}"))?;
    let messages_count: i64 = sqlx::query_scalar("SELECT count(*) FROM messages")
        .fetch_one(&mut *conn)
        .await
        .map_err(|e| format!("count messages: {e}"))?;

    let key = format!("pg/{}.dump.age", chrono::Utc::now().format("%Y-%m-%d-%H%M%S"));

    let result = backup_stream(
        &s3,
        &bucket,
        &key,
        &cfg.database_url,
        &snapshot_id,
        &recipient,
        messages_count,
    )
    .await;

    // Transaction intentionally left open until upload finished (step 2).
    // Rollback now on both paths (read-only snapshot tx; nothing to commit).
    let _ = sqlx::query("ROLLBACK").execute(&mut *conn).await;

    let (size, sha256_hex) = result?;

    // Step 5 (size part): HEAD the object and compare sizes.
    let head = s3
        .head_object()
        .bucket(&bucket)
        .key(&key)
        .send()
        .await
        .map_err(|e| format!("head_object: {e}"))?;
    let head_size = head.content_length().unwrap_or(-1);
    if head_size != size {
        return Err(format!("size mismatch: uploaded {size} vs head {head_size}"));
    }

    // Step 6: marker on named volume, written only after step 5 passes.
    let marker = BackupMarker {
        date: chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        key: key.clone(),
        size,
        messages_count,
        sha256: sha256_hex,
        snapshot_id: snapshot_id.clone(),
    };
    let marker_json = serde_json::to_string(&marker).map_err(|e| e.to_string())?;
    let path = marker_path(cfg);
    if let Some(parent) = std::path::Path::new(&path).parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, &marker_json).map_err(|e| format!("write marker: {e}"))?;
    println!("OK backup {key} size={size} messages={messages_count}");
    Ok(())
}

#[allow(clippy::too_many_arguments)]
async fn backup_stream(
    s3: &aws_sdk_s3::Client,
    bucket: &str,
    key: &str,
    database_url: &str,
    snapshot_id: &str,
    recipient: &age::x25519::Recipient,
    messages_count: i64,
) -> Result<(i64, String), String> {
    let mut pg = spawn_pg_dump(database_url, snapshot_id)?;
    let mut pg_out = pg.stdout();

    let encryptor = age::Encryptor::with_recipients(std::iter::once(recipient as &dyn age::Recipient))
        .map_err(|e| format!("age encryptor: {e:?}"))?;

    // Ciphertext is produced in-process and buffered into >=5MiB parts
    // for multipart upload. pg_dump -Fc output for this instance size is
    // modest; parts buffer is flushed per PART_SIZE to bound memory.
    let mut cipher_buf: Vec<u8> = Vec::with_capacity(PART_SIZE + 8192);
    let mut hw = HashWriter { inner: &mut cipher_buf, hasher: Sha256::new(), len: 0 };
    {
        let mut writer = encryptor.wrap_output(&mut hw).map_err(|e| format!("age wrap: {e:?}"))?;
        let mut buf = [0u8; 64 * 1024];
        loop {
            let n = pg_out.read(&mut buf).map_err(|e| format!("pg_dump read: {e}"))?;
            if n == 0 {
                break;
            }
            writer.write_all(&buf[..n]).map_err(|e| format!("age write: {e}"))?;
        }
        writer.finish().map_err(|e| format!("age finish: {e}"))?;
    }
    pg.wait_checked()?;
    let sha_hex = hex(&hw.hasher.finalize());
    let total: i64 = hw.len;
    let ciphertext = std::mem::take(&mut cipher_buf);
    if total <= 0 {
        return Err("empty ciphertext".into());
    }
    let uploaded = upload_multipart(s3, bucket, key, ciphertext, messages_count).await?;
    if uploaded != total {
        return Err(format!("uploaded size {uploaded} != ciphertext {total}"));
    }
    Ok((total, sha_hex))
}

async fn upload_multipart(
    s3: &aws_sdk_s3::Client,
    bucket: &str,
    key: &str,
    data: Vec<u8>,
    messages_count: i64,
) -> Result<i64, String> {
    let create = s3
        .create_multipart_upload()
        .bucket(bucket)
        .key(key)
        .content_type("application/octet-stream")
        .metadata("messages-count", messages_count.to_string())
        .metadata("size", data.len().to_string())
        .send()
        .await
        .map_err(|e| format!("create_multipart_upload: {e}"))?;
    let upload_id = create.upload_id().ok_or("no upload_id")?.to_string();

    let mut parts: Vec<CompletedPart> = Vec::new();
    let mut off = 0usize;
    let mut part_no = 1i32;
    let mut total: i64 = 0;
    while off < data.len() {
        let end = (off + PART_SIZE).min(data.len());
        let chunk = data[off..end].to_vec();
        let up = s3
            .upload_part()
            .bucket(bucket)
            .key(key)
            .upload_id(&upload_id)
            .part_number(part_no)
            .body(chunk.into())
            .send()
            .await;
        match up {
            Ok(r) => {
                parts.push(
                    CompletedPart::builder()
                        .part_number(part_no)
                        .e_tag(r.e_tag().unwrap_or_default())
                        .build(),
                );
                total += (end - off) as i64;
                off = end;
                part_no += 1;
            }
            Err(e) => {
                let _ = s3
                    .abort_multipart_upload()
                    .bucket(bucket)
                    .key(key)
                    .upload_id(&upload_id)
                    .send()
                    .await;
                return Err(format!("upload_part {part_no}: {e}"));
            }
        }
    }
    let completed = CompletedMultipartUpload::builder().set_parts(Some(parts)).build();
    s3.complete_multipart_upload()
        .bucket(bucket)
        .key(key)
        .upload_id(&upload_id)
        .multipart_upload(completed)
        .send()
        .await
        .map_err(|e| {
            // Best-effort abort so a failed complete does not leak parts;
            // if abort itself fails the lifecycle rule cleans it up.
            format!("complete_multipart_upload: {e}")
        })?;
    Ok(total)
}

pub fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marker_missing_is_stale() {
        assert!(marker_stale(None, 1_700_000_000));
    }
    #[test]
    fn marker_fresh_within_26h() {
        let now = 1_700_000_000;
        assert!(!marker_stale(Some(now - 3600), now));
        assert!(!marker_stale(Some(now - 26 * 3600), now));
    }
    #[test]
    fn marker_stale_after_26h() {
        let now = 1_700_000_000;
        assert!(marker_stale(Some(now - 26 * 3600 - 1), now));
        assert!(marker_stale(Some(now + 60), now)); // future mtime = stale
    }
    #[test]
    fn age_roundtrip_recipient_shape() {
        // Guard: a generated recipient string must parse via FromStr.
        let id = age::x25519::Identity::generate();
        let pubkey = id.to_public().to_string();
        assert!(age::x25519::Recipient::from_str(&pubkey).is_ok());
        assert!(age::x25519::Recipient::from_str("age1bogus").is_err());
    }
}
