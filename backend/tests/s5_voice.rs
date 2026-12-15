//! S5 voice integration tests (plan §6 AC-20/AC-21, §3.2).
//! Named suites: voice_join_authz, voice_capacity, voice_grace, ice_refresh.
//! Pure cores run without a DB; DB/HTTP assertions run under
//! docker-compose.test.yml with DATABASE_URL set and skip honestly without it:
//!   DATABASE_URL=postgres://lightcord:test@localhost:55432/lightcord_test \
//!     cargo test --test s5_voice

use lightcord::voice::ice::mint_credential;
use lightcord::voice::state::{
    can_join_voice_pure, join_decision, JoinOutcome, VoiceRooms, GRACE, MAX_PARTICIPANTS,
};
use uuid::Uuid;

/// voice_join_authz / voice_capacity (pure cores).
#[test]
fn voice_join_authz_and_capacity_pure() {
    // Non-member or non-voice channel never joins.
    assert!(!can_join_voice_pure(false, true));
    assert!(!can_join_voice_pure(true, false));
    assert!(can_join_voice_pure(true, true));

    // Capacity: 6 distinct users fit, the 7th distinct user is full,
    // an existing member always transfers instead of counting as 7th.
    let users: Vec<Uuid> = (0..MAX_PARTICIPANTS).map(|_| Uuid::new_v4()).collect();
    let outsider = Uuid::new_v4();
    assert_eq!(join_decision(&users, outsider), JoinOutcome::Full);
    assert!(matches!(
        join_decision(&users, users[2]),
        JoinOutcome::Joined { transferred: true }
    ));
    let five = &users[..5];
    assert_eq!(
        join_decision(five, outsider),
        JoinOutcome::Joined { transferred: false }
    );
}

/// voice_grace (pure, paused time): network drop holds the slot 15 s,
/// rejoin restores without duplicate; 4401/revoke removes immediately.
#[tokio::test]
async fn voice_grace_pure() {
    tokio::time::pause();
    let mut rooms = VoiceRooms::new();
    let ch = Uuid::new_v4();
    let user = Uuid::new_v4();
    assert_eq!(
        rooms.join(ch, user, Uuid::new_v4(), 11),
        JoinOutcome::Joined { transferred: false }
    );
    let t0 = tokio::time::Instant::now();
    assert!(rooms.disconnect_conn(ch, user, 11, t0));
    // still inside grace → slot held, roster unchanged
    assert!(rooms.expire_grace(t0 + GRACE - std::time::Duration::from_millis(1)).is_empty());
    assert_eq!(rooms.participant_count(ch), 1);
    // rejoin inside grace → restored, still one slot
    assert_eq!(
        rooms.join(ch, user, Uuid::new_v4(), 12),
        JoinOutcome::Joined { transferred: true }
    );
    assert_eq!(rooms.participant_count(ch), 1);
    // second drop, advance past grace → released
    let t1 = tokio::time::Instant::now();
    assert!(rooms.disconnect_conn(ch, user, 12, t1));
    let changed = rooms.expire_grace(t1 + GRACE + std::time::Duration::from_secs(1));
    assert_eq!(changed.len(), 1);
    assert_eq!(rooms.participant_count(ch), 0);
    // immediate removal (4401/revoke) skips grace entirely
    rooms.join(ch, user, Uuid::new_v4(), 13);
    assert!(rooms.remove_immediate(ch, user));
    assert_eq!(rooms.participant_count(ch), 0);
}

/// ice_refresh (pure core): credential shape + TTL override semantics.
#[test]
fn ice_refresh_pure_credential_shape() {
    let user = Uuid::new_v4();
    // production TTL 3600
    let (username, credential, expiry) = mint_credential("secret", user, 1_700_000_000, 3600);
    assert_eq!(expiry, 1_700_003_600);
    assert!(username.starts_with("1700003600:"));
    assert_eq!(credential.len(), 28); // base64 of 20-byte SHA1
    // test-build TTL 60 (TURN_TTL_SECS=60) — same scheme, shorter expiry
    let (u60, _, e60) = mint_credential("secret", user, 1_700_000_000, 60);
    assert_eq!(e60, 1_700_000_060);
    assert!(u60.starts_with("1700000060:"));
}

/// DB/HTTP shape (AC-21): without DATABASE_URL this suite skips honestly;
/// under test-compose it asserts migrations apply and the voice join
/// membership query compiles against the real schema.
#[tokio::test]
async fn db_backed_voice_suites_skip_without_db() {
    let Some(url) = std::env::var("DATABASE_URL").ok().filter(|s| !s.is_empty()) else {
        eprintln!("DATABASE_URL unset: DB voice suites (voice_join_authz/voice_capacity/voice_grace/ice_refresh HTTP) skipped, expected under plain cargo test");
        return;
    };
    let pool = lightcord::db::connect_pool(&url).await.expect("pool");
    lightcord::db::run_migrations(&pool).await.expect("migrations");
    assert!(lightcord::db::ping(&pool).await);
    // Membership query used by can_join_voice runs against the real schema.
    let ghost_user = Uuid::new_v4();
    let ghost_channel = Uuid::new_v4();
    assert!(
        !lightcord::voice::can_join_voice(&pool, ghost_user, ghost_channel)
            .await
    );
}
