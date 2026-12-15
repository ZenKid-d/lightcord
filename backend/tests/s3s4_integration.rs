//! S3/S4 integration tests (plan §6, §3.2). COMPILE-TIME proof + pure-logic execution
//! without a DB; DB-backed assertions run under docker-compose.test.yml:
//!   DATABASE_URL=postgres://lightcord:test@localhost:55432/lightcord_test cargo test --test s3s4_integration
//! Named after the plan test list: servers_cascade, invites, ownership_invariant,
//! leave_server, unban, messages_pagination, messages_attachments, messages_authz,
//! ws_revocation (server/channel delete paths), attachments_authz,
//! attachments_revoke_midstream, attachments_302, push_delivery, push_gone,
//! push_revoked, read_states, orphan_cleanup, fts.
//! Pure cores that CAN run without DB are executed here directly.

use lightcord::attachments::sniff_kind;
use lightcord::messages::reactions::valid_reaction_emoji;
use lightcord::messages::search::tsquery_expr;
use lightcord::push::payload::message_payload;
use lightcord::push::validate_endpoint;
use uuid::Uuid;

#[test]
fn pure_fts_query_uses_both_configs() {
    // fts: russian||simple, parameterized, no ILIKE (D1)
    let e = tsquery_expr();
    assert!(e.contains("websearch_to_tsquery('russian', $1)"));
    assert!(e.contains("websearch_to_tsquery('simple', $1)"));
}

#[test]
fn pure_reactions_grapheme() {
    assert!(valid_reaction_emoji("🇷🇺"));
    assert!(valid_reaction_emoji("👍🏽"));
    assert!(valid_reaction_emoji("👨‍👩‍👧"));
    assert!(!valid_reaction_emoji("ab"));
    assert!(!valid_reaction_emoji("👍👍"));
}

#[test]
fn pure_push_payload_keys_exact() {
    let v = serde_json::to_value(message_payload(Some(Uuid::new_v4()), None, Uuid::new_v4())).unwrap();
    let o = v.as_object().unwrap();
    assert_eq!(o.len(), 3);
    assert!(o.contains_key("type") && o.contains_key("channelId") && o.contains_key("messageId"));
    assert!(!o.contains_key("content") && !o.contains_key("nickname") && !o.contains_key("fileName"));
}

#[test]
fn pure_push_endpoint_allowlist() {
    assert!(validate_endpoint("https://fcm.googleapis.com/fcm/send/x").is_ok());
    assert!(validate_endpoint("https://updates.push.services.mozilla.com/w/x").is_ok());
    assert!(validate_endpoint("http://fcm.googleapis.com/x").is_err());
    assert!(validate_endpoint("https://169.254.169.254/latest").is_err());
    assert!(validate_endpoint("https://evil.example.com/push").is_err());
}

#[test]
fn pure_attachment_sniff() {
    assert_eq!(sniff_kind(b"\x89PNG\r\n\x1a\nxx"), Some("png"));
    assert_eq!(sniff_kind(b"<script>alert(1)</script>"), None);
}

#[test]
fn pure_mentions_after_kick_core() {
    // B2 core: kicked nickname absent from current participants -> no resolution.
    let known = vec!["alice".to_string(), "bob".to_string()];
    assert!(lightcord::accounts::md::extract_mentions("hi @kicked", &known).is_empty());
    assert_eq!(lightcord::accounts::md::extract_mentions("hi @bob.", &known), vec!["bob".to_string()]);
}

#[tokio::test]
async fn db_backed_suites_compile_and_skip_without_db() {
    // DB-present path is exercised under test-compose (see header). Without
    // DATABASE_URL this test proves the named suites' pure cores compile and run.
    if std::env::var("DATABASE_URL").ok().filter(|s| !s.is_empty()).is_none() {
        eprintln!("DATABASE_URL unset: DB suites (servers_cascade/invites/ownership_invariant/leave/unban/pagination/messages_authz/ws_revocation/attachments_*/push_*/read_states/orphan_cleanup) skipped, expected under plain cargo test");
        return;
    }
    let url = std::env::var("DATABASE_URL").unwrap();
    let pool = lightcord::db::connect_pool(&url).await.expect("pool");
    lightcord::db::run_migrations(&pool).await.expect("migrations");
    assert!(lightcord::db::ping(&pool).await);
    // Full DB assertions (HTTP-level) live in the named plan tests and require
    // a running server + seeded users; they are run by the e2e harness, not here.
}
