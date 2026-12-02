-- Milestone M1: Account-based schema with Google Sign-In, SSAID-derived deviceHash,
-- nonce-to-device binding, append-only rebind history, and Token v2.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS accounts (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    google_sub        TEXT NOT NULL UNIQUE, -- Immutable Google subject ID
    email             TEXT NOT NULL,        -- Display & receipts only (not identity)
    display_name      TEXT NOT NULL DEFAULT '',
    trial_claimed_at  TIMESTAMPTZ,          -- Enforces 1 trial per account ever
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS auth_nonces (
    nonce_hash        TEXT PRIMARY KEY,
    device_hash       TEXT NOT NULL,        -- Bound to requesting device at issue
    expires_at        TIMESTAMPTZ NOT NULL,
    used_at           TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS devices (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    device_hash       TEXT NOT NULL,        -- Server HMAC-SHA256(pepper, client deviceId)
    device_label      TEXT NOT NULL,        -- Human label e.g. "Pixel 7"
    last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (account_id, device_hash)
);

CREATE TABLE IF NOT EXISTS device_sessions (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    device_id         UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    install_id_hash   TEXT NOT NULL,        -- Per-install marker; scopes session across reinstalls
    session_hash      TEXT NOT NULL UNIQUE,
    device_token_hash TEXT NOT NULL UNIQUE, -- Scoped X-Device-Token (rotated on POST /refresh)
    expires_at        TIMESTAMPTZ NOT NULL,
    revoked_at        TIMESTAMPTZ,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_device_sessions_account ON device_sessions (account_id) WHERE revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS orders (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_id        UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider          TEXT NOT NULL CHECK (provider IN ('razorpay', 'paddle')),
    provider_order_id TEXT NOT NULL UNIQUE,
    email             TEXT NOT NULL,
    plan              TEXT NOT NULL CHECK (plan IN ('weekly', 'monthly')),
    currency          TEXT NOT NULL CHECK (char_length(currency) = 3),
    amount_minor      INTEGER NOT NULL CHECK (amount_minor > 0),
    status            TEXT NOT NULL CHECK (status IN ('pending', 'paid', 'refunded')) DEFAULT 'pending',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    paid_at           TIMESTAMPTZ,
    refunded_at       TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS keys (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_account_id  UUID NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    key_hash          TEXT NOT NULL UNIQUE, -- SHA-256 hex of normalized key
    key_prefix        TEXT NOT NULL,        -- Short masked prefix (never log full key)
    plan              TEXT NOT NULL CHECK (plan IN ('trial', 'weekly', 'monthly')),
    order_id          UUID REFERENCES orders(id) ON DELETE SET NULL,
    status            TEXT NOT NULL CHECK (status IN ('unused', 'active', 'revoked', 'expired')) DEFAULT 'unused',
    activated_at      TIMESTAMPTZ,
    expires_at        TIMESTAMPTZ,
    last_rebound_at   TIMESTAMPTZ,          -- Server-side 30-day rebind timer
    rebind_count      INTEGER NOT NULL DEFAULT 0,
    revoked_reason    TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_keys_owner ON keys (owner_account_id, status);
CREATE INDEX IF NOT EXISTS idx_keys_order ON keys (order_id) WHERE order_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS bindings (
    key_id            UUID PRIMARY KEY REFERENCES keys(id) ON DELETE CASCADE,
    device_id         UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    device_hash       TEXT NOT NULL,
    bound_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    active            BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE INDEX IF NOT EXISTS idx_bindings_device ON bindings (device_hash) WHERE active = TRUE;

CREATE TABLE IF NOT EXISTS key_rebinds (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key_id            UUID NOT NULL REFERENCES keys(id) ON DELETE CASCADE,
    from_device_hash  TEXT NOT NULL,
    to_device_hash    TEXT NOT NULL,
    rebound_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    reason            TEXT NOT NULL DEFAULT 'self_serve'
);

CREATE INDEX IF NOT EXISTS idx_key_rebinds_key ON key_rebinds (key_id, rebound_at DESC);

-- Daily ops job `cleanupExpiredRateLimits`:
-- DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL '1 day';
CREATE TABLE IF NOT EXISTS rate_limits (
    bucket_key        TEXT PRIMARY KEY,
    window_start      TIMESTAMPTZ NOT NULL,
    hit_count         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id                BIGSERIAL PRIMARY KEY,
    event_type        TEXT NOT NULL,
    account_id        UUID REFERENCES accounts(id) ON DELETE SET NULL,
    order_id          UUID REFERENCES orders(id) ON DELETE SET NULL,
    key_id            UUID REFERENCES keys(id) ON DELETE SET NULL,
    device_hash       TEXT,
    meta_json         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
