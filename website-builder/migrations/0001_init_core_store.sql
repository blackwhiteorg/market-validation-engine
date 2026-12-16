-- Website Builder core store schema (independent from the Gateway Supabase project).
-- Target: Cloudflare D1 (SQLite). Portable standard SQL/JSON; no Cloudflare-specific objects.
-- Version: 1 (0001_init_core_store). Never touches Gateway tables or supabase/migrations.
-- Tenant boundary: every site-scoped table carries site_id NOT NULL and composite/site-scoped keys.

CREATE TABLE IF NOT EXISTS website_builder_schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  email TEXT NOT NULL COLLATE NOCASE UNIQUE,
  display_name TEXT,
  password_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS sites (
  id TEXT PRIMARY KEY NOT NULL,
  public_slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  site_type TEXT NOT NULL CHECK (site_type IN ('corporate', 'catalog', 'shop')),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_sites_id_site ON sites(id);

CREATE TABLE IF NOT EXISTS site_members (
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('owner', 'editor', 'viewer')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'removed')),
  created_at TEXT NOT NULL,
  deleted_at TEXT,
  PRIMARY KEY (site_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_site_members_user ON site_members(user_id, site_id);

CREATE TABLE IF NOT EXISTS site_settings (
  site_id TEXT PRIMARY KEY NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  settings_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(settings_json)),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS site_pages (
  id TEXT PRIMARY KEY NOT NULL,
  site_id TEXT NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  content_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(content_json)),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  deleted_at TEXT,
  UNIQUE (site_id, id),
  UNIQUE (site_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_site_pages_site ON site_pages(site_id, updated_at);

-- Idempotency keys are scoped by (scope, key); site_id is mandatory for site-scoped rows
-- and recorded for user-scoped site creation once the site exists.
CREATE TABLE IF NOT EXISTS idempotency_keys (
  scope TEXT NOT NULL,
  key TEXT NOT NULL,
  site_id TEXT REFERENCES sites(id) ON DELETE CASCADE,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL CHECK (json_valid(response_json)),
  created_at TEXT NOT NULL,
  expires_at TEXT,
  PRIMARY KEY (scope, key),
  CHECK (scope LIKE 'site:%' OR site_id IS NULL OR scope LIKE 'user:%')
);
CREATE INDEX IF NOT EXISTS idx_idempotency_site ON idempotency_keys(site_id, created_at);

INSERT OR IGNORE INTO website_builder_schema_migrations (version, name, applied_at)
VALUES (1, '0001_init_core_store', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
