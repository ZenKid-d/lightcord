-- LightCord 0001_init.sql (plan 4.6)
-- Forward-only migrations. Rollback = restore from dump/snapshot (RPO 24h).

CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------- users
CREATE TABLE users (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nickname         citext NOT NULL UNIQUE CHECK (char_length(nickname::text) BETWEEN 2 AND 32),
    email            citext NOT NULL UNIQUE CHECK (char_length(email::text) <= 254),
    password_hash    text NOT NULL,
    avatar_key       text NULL,
    avatar_sha256    bytea NULL,
    is_instance_owner boolean NOT NULL DEFAULT false,
    created_at       timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX one_instance_owner ON users (is_instance_owner) WHERE is_instance_owner;

-- ------------------------------------------------- registration_applications
-- decided_at is set on ANY decision (approve/reject/expire).
-- Hash retention: rejected/expired keep hash until decided_at + 30 days (login branches 403).
-- Approved: hash moves to users and is zeroed immediately.
CREATE TABLE registration_applications (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    nickname       citext NOT NULL CHECK (char_length(nickname::text) BETWEEN 2 AND 32),
    email          citext NOT NULL CHECK (char_length(email::text) <= 254),
    password_hash  text NULL,
    status         text NOT NULL CHECK (status IN ('pending','approved','rejected','expired')),
    created_at     timestamptz NOT NULL DEFAULT now(),
    decided_at     timestamptz NULL,
    decided_by     uuid NULL REFERENCES users(id)
);
CREATE UNIQUE INDEX applications_pending_nickname ON registration_applications (nickname) WHERE status = 'pending';
CREATE UNIQUE INDEX applications_pending_email    ON registration_applications (email)    WHERE status = 'pending';
CREATE INDEX applications_lookup_idx ON registration_applications (nickname, email, created_at DESC);

-- ---------------------------------------------------------------- sessions
CREATE TABLE sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  bytea NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sessions_token_hash_idx ON sessions (token_hash);
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- ---------------------------------------------------------------- servers
CREATE TABLE servers (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    icon_key   text NULL,
    icon_sha256 bytea NULL,
    owner_id   uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE server_members (
    server_id uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role      text NOT NULL CHECK (role IN ('admin','member')),
    joined_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, user_id)
);
CREATE INDEX server_members_user_idx ON server_members (user_id);
-- Owner invariant: servers.owner_id always has a server_members row role='admin'.
-- Enforced in transfer-ownership tx (SELECT ... FOR UPDATE) + ownership_invariant.rs test.

CREATE TABLE server_bans (
    server_id uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    user_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (server_id, user_id)
);

CREATE TABLE invites (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id  uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    token_hash bytea NOT NULL UNIQUE,
    created_by uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    revoked_at timestamptz NULL
);
-- Exactly one active invite per server.
CREATE UNIQUE INDEX invites_one_active ON invites (server_id) WHERE revoked_at IS NULL;

CREATE TABLE channels (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    server_id  uuid NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
    kind       text NOT NULL CHECK (kind IN ('text','voice')),
    name       text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    position   int NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX channels_server_idx ON channels (server_id, position);

CREATE TABLE dm_threads (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_low   uuid NOT NULL REFERENCES users(id),
    user_high  uuid NOT NULL REFERENCES users(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (user_low < user_high),
    UNIQUE (user_low, user_high)
);

CREATE TABLE messages (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    channel_id   uuid NULL REFERENCES channels(id) ON DELETE CASCADE,
    dm_thread_id uuid NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
    author_id    uuid NOT NULL REFERENCES users(id),
    content      text NOT NULL CHECK (char_length(content) <= 4000),
    created_at   timestamptz NOT NULL DEFAULT now(),
    edited_at    timestamptz NULL,
    CHECK ((channel_id IS NULL) <> (dm_thread_id IS NULL))
);
CREATE INDEX messages_channel_created_idx ON messages (channel_id, created_at DESC, id DESC);
CREATE INDEX messages_dm_created_idx      ON messages (dm_thread_id, created_at DESC, id DESC);

CREATE TABLE message_reactions (
    message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    emoji      text NOT NULL CHECK (octet_length(emoji) <= 32),
    PRIMARY KEY (message_id, user_id, emoji)
);

CREATE TABLE attachments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    message_id   uuid NULL REFERENCES messages(id) ON DELETE CASCADE,
    uploader_id  uuid NOT NULL REFERENCES users(id),
    storage_key  text NOT NULL UNIQUE,
    thumb_key    text NULL,
    sha256       bytea NOT NULL,
    thumb_sha256 bytea NULL,
    file_name    text NOT NULL CHECK (char_length(file_name) <= 255),
    size_bytes   bigint NOT NULL CHECK (size_bytes BETWEEN 1 AND 52428800),
    mime_type    text NOT NULL,
    inline_kind  text NULL CHECK (inline_kind IN ('png','jpeg','gif','webp')),
    created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX attachments_message_idx ON attachments (message_id);
CREATE INDEX attachments_pending_uploader_idx ON attachments (uploader_id) WHERE message_id IS NULL;

CREATE TABLE mentions (
    message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    user_id    uuid NOT NULL REFERENCES users(id),
    PRIMARY KEY (message_id, user_id)
);

CREATE TABLE read_states (
    user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    channel_id          uuid NULL REFERENCES channels(id) ON DELETE CASCADE,
    dm_thread_id        uuid NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
    last_read_message_id uuid NULL,
    last_read_at        timestamptz NOT NULL DEFAULT now(),
    CHECK ((channel_id IS NULL) <> (dm_thread_id IS NULL))
);
CREATE UNIQUE INDEX read_states_channel_uq ON read_states (user_id, channel_id) WHERE channel_id IS NOT NULL;
CREATE UNIQUE INDEX read_states_dm_uq      ON read_states (user_id, dm_thread_id) WHERE dm_thread_id IS NOT NULL;

CREATE TABLE push_subscriptions (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_id uuid NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    endpoint   text NOT NULL UNIQUE,
    p256dh     text NOT NULL,
    auth       text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_subscriptions_session_idx ON push_subscriptions (session_id);
CREATE INDEX push_subscriptions_user_idx    ON push_subscriptions (user_id);

CREATE TABLE notification_settings (
    user_id                uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    level                  text NOT NULL DEFAULT 'dm_mentions' CHECK (level IN ('dm_mentions','all')),
    push_enabled           boolean NOT NULL DEFAULT true,
    admin_application_push boolean NOT NULL DEFAULT false
);

-- audit_log: minimal extension beyond spec (N-A13), needed for revoke replay after restore.
CREATE TABLE audit_log (
    id          bigserial PRIMARY KEY,
    actor_id    uuid NULL REFERENCES users(id),
    action      text NOT NULL,
    target_type text NOT NULL,
    target_id   text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at);

CREATE TABLE s3_deletions (
    id          bigserial PRIMARY KEY,
    storage_key text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    done_at     timestamptz NULL,
    attempts    int NOT NULL DEFAULT 0
);
CREATE INDEX s3_deletions_pending_idx ON s3_deletions (id) WHERE done_at IS NULL;

-- ------------------------------------------------------------- outbox triggers
-- AFTER DELETE/UPDATE triggers: cover every cascade (server -> channels -> messages -> attachments)
-- without hand-maintained key SELECT lists in each delete path.
CREATE OR REPLACE FUNCTION enqueue_s3_delete(key text) RETURNS void
LANGUAGE sql AS $$
    INSERT INTO s3_deletions(storage_key) VALUES (key) WHERE key IS NOT NULL AND key <> '';
$$;

CREATE OR REPLACE FUNCTION trg_attachments_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM enqueue_s3_delete(OLD.storage_key);
    PERFORM enqueue_s3_delete(OLD.thumb_key);
    RETURN OLD;
END $$;
CREATE TRIGGER attachments_after_delete
AFTER DELETE ON attachments FOR EACH ROW EXECUTE FUNCTION trg_attachments_delete();

-- NOTE: AFTER DELETE ON users is forward-compat (no user-deletion path in v1);
-- kept so a future delete path enqueues avatar cleanup automatically.
CREATE OR REPLACE FUNCTION trg_users_avatar() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM enqueue_s3_delete(OLD.avatar_key);
        RETURN OLD;
    END IF;
    PERFORM enqueue_s3_delete(OLD.avatar_key);
    RETURN NEW;
END $$;
CREATE TRIGGER users_avatar_after_delete
AFTER DELETE ON users FOR EACH ROW EXECUTE FUNCTION trg_users_avatar();
CREATE TRIGGER users_avatar_after_update
AFTER UPDATE OF avatar_key ON users FOR EACH ROW
WHEN (OLD.avatar_key IS DISTINCT FROM NEW.avatar_key)
EXECUTE FUNCTION trg_users_avatar();

CREATE OR REPLACE FUNCTION trg_servers_icon() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        PERFORM enqueue_s3_delete(OLD.icon_key);
        RETURN OLD;
    END IF;
    PERFORM enqueue_s3_delete(OLD.icon_key);
    RETURN NEW;
END $$;
CREATE TRIGGER servers_icon_after_delete
AFTER DELETE ON servers FOR EACH ROW EXECUTE FUNCTION trg_servers_icon();
CREATE TRIGGER servers_icon_after_update
AFTER UPDATE OF icon_key ON servers FOR EACH ROW
WHEN (OLD.icon_key IS DISTINCT FROM NEW.icon_key)
EXECUTE FUNCTION trg_servers_icon();

-- TRUNCATE does not fire row triggers; forbid it at DB level (defense in depth over runbook rule).
CREATE OR REPLACE FUNCTION forbid_truncate() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'TRUNCATE is forbidden on lightcord tables (breaks s3_deletions outbox); use DELETE' USING ERRCODE = '55000';
END $$;
CREATE TRIGGER users_no_truncate BEFORE TRUNCATE ON users
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER attachments_no_truncate BEFORE TRUNCATE ON attachments
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER servers_no_truncate BEFORE TRUNCATE ON servers
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER messages_no_truncate BEFORE TRUNCATE ON messages
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER sessions_no_truncate BEFORE TRUNCATE ON sessions
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
CREATE TRIGGER push_subscriptions_no_truncate BEFORE TRUNCATE ON push_subscriptions
FOR EACH STATEMENT EXECUTE FUNCTION forbid_truncate();
