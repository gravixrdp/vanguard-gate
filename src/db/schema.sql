-- Vanguard Gate :: core schema
-- Every table is scoped by chat_id so one deployment can serve many communities.

CREATE TABLE IF NOT EXISTS chats (
  id            BIGINT PRIMARY KEY,
  kind          TEXT NOT NULL DEFAULT 'supergroup',
  title         TEXT,
  username      TEXT,
  owner_id      BIGINT,
  settings      JSONB NOT NULL DEFAULT '{}'::JSONB,
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS gate_channels (
  id                    BIGSERIAL PRIMARY KEY,
  chat_id               BIGINT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  channel_ref           TEXT NOT NULL,
  channel_id            BIGINT,
  title                 TEXT,
  invite_url            TEXT,
  requires_join_request BOOLEAN NOT NULL DEFAULT FALSE,
  position              INT NOT NULL DEFAULT 0,
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (chat_id, channel_ref)
);

CREATE INDEX IF NOT EXISTS gate_channels_chat_idx ON gate_channels (chat_id, position);

CREATE TABLE IF NOT EXISTS members (
  chat_id      BIGINT NOT NULL,
  user_id      BIGINT NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending'
               CHECK (status IN ('pending', 'verified', 'banned', 'left')),
  source       TEXT NOT NULL DEFAULT 'unknown'
               CHECK (source IN ('unknown', 'join_request', 'invite', 'direct_add', 'command')),
  inviter_id   BIGINT,
  invite_ref   TEXT,
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at  TIMESTAMPTZ,
  unlocked_at  TIMESTAMPTZ,
  attempts     INT NOT NULL DEFAULT 0,
  last_check_at TIMESTAMPTZ,
  notes        JSONB NOT NULL DEFAULT '{}'::JSONB,
  PRIMARY KEY (chat_id, user_id)
);

CREATE INDEX IF NOT EXISTS members_status_idx ON members (chat_id, status);
CREATE INDEX IF NOT EXISTS members_joined_idx ON members (chat_id, joined_at DESC);

CREATE TABLE IF NOT EXISTS invite_links (
  chat_id    BIGINT NOT NULL,
  user_id    BIGINT NOT NULL,
  ref        TEXT NOT NULL,
  url        TEXT NOT NULL,
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id),
  UNIQUE (chat_id, ref)
);

CREATE TABLE IF NOT EXISTS referrals (
  id          BIGSERIAL PRIMARY KEY,
  chat_id     BIGINT NOT NULL,
  inviter_id  BIGINT NOT NULL,
  invitee_id  BIGINT NOT NULL,
  ref         TEXT,
  status      TEXT NOT NULL DEFAULT 'active'
              CHECK (status IN ('active', 'left', 'reverted')),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  left_at     TIMESTAMPTZ,
  UNIQUE (chat_id, invitee_id)
);

CREATE INDEX IF NOT EXISTS referrals_inviter_idx ON referrals (chat_id, inviter_id, status);

CREATE TABLE IF NOT EXISTS join_requests (
  chat_id     BIGINT NOT NULL,
  user_id     BIGINT NOT NULL,
  query_id    TEXT,
  decided     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_at  TIMESTAMPTZ,
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS whitelist (
  chat_id    BIGINT NOT NULL,
  user_id    BIGINT NOT NULL,
  reason     TEXT,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE IF NOT EXISTS blocklist (
  id         BIGSERIAL PRIMARY KEY,
  user_id    BIGINT NOT NULL,
  chat_id    BIGINT,
  reason     TEXT,
  created_by BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Upgrades from the first draft used (user_id, chat_id) as the primary key,
-- which made global blocks impossible. Both statements are idempotent.
ALTER TABLE blocklist DROP CONSTRAINT IF EXISTS blocklist_pkey;
ALTER TABLE blocklist ALTER COLUMN chat_id DROP NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS blocklist_scope_idx ON blocklist (user_id, COALESCE(chat_id, 0));

CREATE TABLE IF NOT EXISTS events (
  id         BIGSERIAL PRIMARY KEY,
  chat_id    BIGINT NOT NULL,
  user_id    BIGINT,
  kind       TEXT NOT NULL,
  payload    JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS events_chat_kind_idx ON events (chat_id, kind, created_at DESC);
CREATE INDEX IF NOT EXISTS events_created_idx ON events (created_at);

CREATE TABLE IF NOT EXISTS analytics_daily (
  chat_id    BIGINT NOT NULL,
  day        DATE NOT NULL,
  joins      INT NOT NULL DEFAULT 0,
  verified   INT NOT NULL DEFAULT 0,
  invites    INT NOT NULL DEFAULT 0,
  leaves     INT NOT NULL DEFAULT 0,
  declines   INT NOT NULL DEFAULT 0,
  raids      INT NOT NULL DEFAULT 0,
  PRIMARY KEY (chat_id, day)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id         BIGSERIAL PRIMARY KEY,
  chat_id    BIGINT,
  actor_id   BIGINT,
  action     TEXT NOT NULL,
  target     TEXT,
  meta       JSONB NOT NULL DEFAULT '{}'::JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_chat_idx ON audit_log (chat_id, created_at DESC);

CREATE TABLE IF NOT EXISTS bot_meta (
  key        TEXT PRIMARY KEY,
  value      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
