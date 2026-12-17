CREATE TABLE IF NOT EXISTS site_releases (
id TEXT PRIMARY KEY NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, version_no INTEGER NOT NULL CHECK (version_no >= 1), task_id TEXT NOT NULL,
status TEXT NOT NULL CHECK (status IN ('working','preview_ready','needs_review','approved','activating','published','superseded','rolled_back','archived')),
content_hash TEXT NOT NULL CHECK (length(content_hash) = 64), snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json)), error_code TEXT, transition_token TEXT,
created_at TEXT NOT NULL, built_at TEXT, published_at TEXT, rolled_back_at TEXT,
UNIQUE (site_id, id), UNIQUE (site_id, version_no));
CREATE INDEX IF NOT EXISTS idx_site_releases_site_status ON site_releases(site_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS idx_site_releases_one_published ON site_releases(site_id) WHERE status = 'published';
CREATE TABLE IF NOT EXISTS release_approvals (
approval_id TEXT PRIMARY KEY NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, release_id TEXT NOT NULL, release_version_no INTEGER NOT NULL,
content_hash TEXT NOT NULL CHECK (length(content_hash) = 64), approved_by TEXT NOT NULL REFERENCES users(id), approved_at TEXT NOT NULL, expires_at TEXT NOT NULL,
status TEXT NOT NULL CHECK (status IN ('active','used','revoked')), consume_token TEXT, used_at TEXT, revoked_at TEXT, revoked_by TEXT,
UNIQUE (site_id, approval_id), FOREIGN KEY (site_id, release_id) REFERENCES site_releases(site_id, id) ON DELETE RESTRICT);
CREATE INDEX IF NOT EXISTS idx_release_approvals_release ON release_approvals(site_id, release_id, status);
CREATE TABLE IF NOT EXISTS deployments (
id TEXT PRIMARY KEY NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, release_id TEXT NOT NULL,
environment TEXT NOT NULL DEFAULT 'public' CHECK (environment IN ('preview','public')), status TEXT NOT NULL CHECK (status IN ('active','superseded','rolled_back','failed')),
version_no INTEGER NOT NULL, previous_release_id TEXT, rollback_of_release_id TEXT, started_at TEXT NOT NULL, active_from TEXT NOT NULL, active_to TEXT,
FOREIGN KEY (site_id, release_id) REFERENCES site_releases(site_id, id) ON DELETE RESTRICT);
CREATE INDEX IF NOT EXISTS idx_deployments_site_active ON deployments(site_id, active_to);
CREATE UNIQUE INDEX IF NOT EXISTS idx_deployments_one_active ON deployments(site_id) WHERE active_to IS NULL AND environment = 'public';
CREATE TABLE IF NOT EXISTS release_preview_tokens (
token_hash TEXT PRIMARY KEY NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, release_id TEXT NOT NULL, created_by TEXT NOT NULL REFERENCES users(id),
scopes_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(scopes_json)), created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT,
UNIQUE (site_id, token_hash), FOREIGN KEY (site_id, release_id) REFERENCES site_releases(site_id, id) ON DELETE RESTRICT);
CREATE INDEX IF NOT EXISTS idx_release_preview_tokens_release ON release_preview_tokens(site_id, release_id);
CREATE TABLE IF NOT EXISTS release_events (
event_id TEXT PRIMARY KEY NOT NULL, site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE, event_type TEXT NOT NULL, release_id TEXT, actor_id TEXT,
from_release_id TEXT, to_release_id TEXT, version_no INTEGER, approval_id TEXT, source TEXT,
payload_redacted TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(payload_redacted)), reason_redacted TEXT, created_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS idx_release_events_site_time ON release_events(site_id, created_at);
CREATE TRIGGER IF NOT EXISTS release_events_no_update BEFORE UPDATE ON release_events BEGIN SELECT RAISE(ABORT, 'release_events_append_only'); END;
CREATE TRIGGER IF NOT EXISTS release_events_no_delete BEFORE DELETE ON release_events BEGIN SELECT RAISE(ABORT, 'release_events_append_only'); END;
INSERT OR IGNORE INTO website_builder_schema_migrations (version, name, applied_at) VALUES (2, '0002_release_pipeline', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
