# LightCord backend — S1/S2 notes (merged into README.md by lead)

Status: S1 backend+infra and S2 accounts implemented. S3–S6 (servers/messages/files/voice/deploy polish) are separate stages by other workers per plan 4.13.

## Run locally (no Docker on this box)
- `cargo check` / `cargo test --lib` — no DB needed (runtime queries only).
- Integration tests in `backend/tests/s2_integration.rs` compile always; DB assertions require `docker-compose.test.yml` (postgres+minio) + `DATABASE_URL`.

## Spikes (plan 4.13)
- Y (Yandex S3: checksum WhenRequired, versioning, Range, lifecycle): **PENDING-VM** — needs bucket/service account. Code defaults set (`storage.rs` region ru-central1, WhenRequired). `storage.rs` returns `None` until `S3_BUCKET/S3_ACCESS_KEY/S3_SECRET_KEY` are set; attachment/avatar paths land in S4.
- C (coturn quota + Refresh): **PENDING-VM**. Config template carries `total-quota=$TOTAL_QUOTA` (default = port count).
- I (IPv6 on VM): **PENDING-VM**. Denied ranges include ::1, fc00::/7, fe80::/10 regardless.
- E (Caddy encode/Range): **PENDING** — `caddy validate` needs caddy binary; Caddyfile written per plan (request_body /api/* 55MB, encode off for attachments/avatar/icon).
- L (Liquid Glass): frontend worker scope.

## Frozen interfaces (do not rename)
- REST: `POST /api/auth/register|login|logout`, `GET /api/auth/me`, `GET /api/admin/applications`, `POST /api/admin/applications/{id}/approve|reject`, `POST /api/admin/users/{id}/reset-password`, `GET /ws`.
- WS frames: client `sub|unsub|activity|client.visibility|voice.*`; server `presence.updated|error{code}|resync|membership.revoked|member.changed|channel.changed|message.*|reaction.updated|unread.updated|mention|dm.created|voice.*`.
- Push payload keys exactly `{type, channelId|dmId, messageId}`.
- Env names per `.env.example` / plan 4.0. Cookie `lc_session`.

## Verify
```
cd backend && cargo check && cargo test --lib
```
