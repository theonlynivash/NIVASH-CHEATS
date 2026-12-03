-- Milestone: Connected app version releases managed from /dev and checked by Android app.

CREATE TABLE IF NOT EXISTS app_releases (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    version_code  INTEGER NOT NULL CHECK (version_code > 0),
    version_name  TEXT NOT NULL,
    download_url  TEXT NOT NULL,
    release_notes TEXT NOT NULL DEFAULT '',
    force_update  BOOLEAN NOT NULL DEFAULT FALSE,
    published_by  TEXT NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_releases_latest ON app_releases (version_code DESC, created_at DESC);
