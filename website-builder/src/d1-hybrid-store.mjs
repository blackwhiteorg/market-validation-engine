// Hybrid D1 store for the Worker: composes the core store (createD1Store) with the
// release pipeline store (createD1ReleaseStore) and adds D1 adapters for preview
// tokens, preview content, and public host/page routing.
// Only SHA-256 token hashes are stored in release_preview_tokens; raw tokens never
// reach the database, logs, or error messages.
import { createD1Store } from './d1-store.mjs';
import { createD1ReleaseStore } from './d1-release-store.mjs';
import { PreviewError } from './preview-access.mjs';

const HASH_RE = /^[a-f0-9]{64}$/;
const PREVIEW_STATES = new Set(['preview_ready', 'needs_review', 'approved']);
const parseJson = (v, fallback) => {
  if (typeof v !== 'string') return v ?? fallback;
  try { return JSON.parse(v); } catch { return fallback; }
};

function pageFromSnapshot(snapshot, siteId, slug, status) {
  const pages = Array.isArray(snapshot && snapshot.pages) ? snapshot.pages : [];
  const row = pages.find((p) => p && p.slug === slug);
  if (!row) return null;
  const content = row.content_json && typeof row.content_json === 'object' && !Array.isArray(row.content_json) ? row.content_json : {};
  return {
    site_id: siteId,
    slug: row.slug,
    title: typeof row.title === 'string' ? row.title : '',
    description: typeof content.description === 'string' ? content.description : '',
    content_json: content,
    status,
    asset_ids: Array.isArray(content.asset_ids) ? content.asset_ids.filter((x) => typeof x === 'string') : [],
  };
}

export function createD1HybridStore({ db, now = () => new Date().toISOString(), newId } = {}) {
  if (!db || typeof db.prepare !== 'function') throw new Error('db required');
  const clock = () => {
    const v = typeof now === 'function' ? now() : now;
    return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
  };
  const first = (sql, ...args) => db.prepare(sql).bind(...args).first();
  const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
  const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
  const changes = (r) => Number(r && r.meta ? r.meta.changes : 0);

  const core = createD1Store({ db, now: clock, newId });
  const release = createD1ReleaseStore({ db, now: clock, newId });

  const tokenView = (row) => {
    if (!row) return null;
    let scopes = [];
    try { scopes = JSON.parse(row.scopes_json || '[]'); } catch { scopes = []; }
    return {
      token_hash: row.token_hash,
      site_id: row.site_id,
      release_id: row.release_id,
      created_by: row.created_by,
      scopes: Array.isArray(scopes) ? scopes : [],
      created_at: row.created_at,
      expires_at: row.expires_at,
      revoked_at: row.revoked_at || null,
    };
  };

  async function releaseRow(siteId, releaseId) {
    return first('SELECT id, site_id, version_no, status, snapshot_json FROM site_releases WHERE site_id = ?1 AND id = ?2', siteId, releaseId);
  }

  return {
    ...core,
    ...release,
    db,
    // Preview access service expects release rows keyed by release_id.
    async releases(siteId) {
      const rows = await release.listReleases(siteId);
      return rows.map((r) => ({ ...r, release_id: r.release_id || r.id }));
    },
    async saveToken(record) {
      if (!record || typeof record.token_hash !== 'string' || !HASH_RE.test(record.token_hash)) {
        throw new PreviewError(409, 'conflict', 'Invalid token hash.');
      }
      try {
        await run(
          'INSERT INTO release_preview_tokens (token_hash, site_id, release_id, created_by, scopes_json, created_at, expires_at, revoked_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)',
          record.token_hash, record.site_id, record.release_id, record.created_by,
          JSON.stringify(Array.isArray(record.scopes) ? record.scopes : []),
          record.created_at || clock(), record.expires_at, record.revoked_at || null
        );
      } catch (err) {
        if (/UNIQUE|PRIMARY KEY|constraint/i.test(String(err && err.message))) {
          throw new PreviewError(409, 'conflict', 'Token hash already exists.');
        }
        throw err;
      }
    },
    async tokenByHash(hash) {
      if (typeof hash !== 'string' || !HASH_RE.test(hash)) return null;
      const row = await first('SELECT token_hash, site_id, release_id, created_by, scopes_json, created_at, expires_at, revoked_at FROM release_preview_tokens WHERE token_hash = ?1', hash);
      return tokenView(row);
    },
    async revokeToken(hash, at) {
      if (typeof hash !== 'string' || !HASH_RE.test(hash)) return false;
      const r = await run('UPDATE release_preview_tokens SET revoked_at = ?1 WHERE token_hash = ?2 AND revoked_at IS NULL', at || clock(), hash);
      return changes(r) > 0;
    },
    async revokeRelease(siteId, releaseId, at) {
      if (typeof siteId !== 'string' || !siteId || typeof releaseId !== 'string' || !releaseId) return 0;
      const r = await run('UPDATE release_preview_tokens SET revoked_at = ?1 WHERE site_id = ?2 AND release_id = ?3 AND revoked_at IS NULL', at || clock(), siteId, releaseId);
      return changes(r);
    },
    async findPreviewPage(siteId, releaseId, slug) {
      if (typeof siteId !== 'string' || !siteId || typeof releaseId !== 'string' || !releaseId || typeof slug !== 'string' || !slug) return null;
      const row = await releaseRow(siteId, releaseId);
      if (!row || row.site_id !== siteId || !PREVIEW_STATES.has(row.status)) return null;
      const page = pageFromSnapshot(parseJson(row.snapshot_json, {}), siteId, slug, 'draft');
      if (!page) return null;
      return { page, site: { id: siteId, version: row.version_no }, assets: await this.assets(siteId, releaseId) };
    },
    async findPublishedPage(siteId, releaseId, slug) {
      if (typeof siteId !== 'string' || !siteId || typeof releaseId !== 'string' || !releaseId || typeof slug !== 'string' || !slug) return null;
      const row = await releaseRow(siteId, releaseId);
      if (!row || row.site_id !== siteId || row.status !== 'published') return null;
      return pageFromSnapshot(parseJson(row.snapshot_json, {}), siteId, slug, 'published');
    },
    async findPublicSite(publicSlug) {
      if (typeof publicSlug !== 'string' || !publicSlug) return null;
      const row = await first(
        'SELECT s.id AS site_id, s.public_slug, s.status, s.deleted_at, s.name, s.site_type, ' +
        'r.id AS release_id, r.site_id AS release_site_id, r.version_no AS release_version_no, r.status AS release_status ' +
        'FROM sites s ' +
        'LEFT JOIN deployments d ON d.site_id = s.id AND d.environment = \'public\' AND d.active_to IS NULL AND d.status = \'active\' ' +
        'LEFT JOIN site_releases r ON r.site_id = s.id AND r.id = d.release_id ' +
        'WHERE s.public_slug = ?1 LIMIT 1',
        publicSlug
      );
      if (!row || !row.release_id || row.release_site_id !== row.site_id || row.release_status !== 'published') return null;
      return {
        site_id: row.site_id,
        public_slug: row.public_slug,
        status: row.status,
        deleted_at: row.deleted_at || null,
        active_release_id: row.release_id,
        release: {
          id: row.release_id,
          site_id: row.release_site_id,
          version_no: row.release_version_no,
          status: row.release_status,
        },
      };
    },
    // Snapshots only persist media references (media_id + sha256); no asset path or
    // bytes exist in D1 migrations. Return normalized references without inventing
    // file paths so unknown preview asset requests still fail closed with 404.
    async assets(siteId, releaseId) {
      if (typeof siteId !== 'string' || !siteId || typeof releaseId !== 'string' || !releaseId) return [];
      const row = await releaseRow(siteId, releaseId);
      if (!row || row.site_id !== siteId) return [];
      const snapshot = parseJson(row.snapshot_json, {});
      const media = Array.isArray(snapshot && snapshot.media) ? snapshot.media : [];
      return media.filter((m) => m && typeof m.media_id === 'string').map((m) => ({
        site_id: siteId, release_id: releaseId, media_id: m.media_id, sha256: m.sha256 || null,
      }));
    },
  };
}
