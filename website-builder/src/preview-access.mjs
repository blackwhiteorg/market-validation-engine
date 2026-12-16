// Private preview access service for website-builder releases.
// Tokens are random 256-bit bearer secrets stored only as SHA-256 hashes.
// Previews are never public, never indexable and never share public caches or assets.
const enc = new TextEncoder();
const TOKEN_RE = /^[a-f0-9]{64}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
export const PREVIEW_URL_BASE = 'https://sites.chabooksaz.ir/p/'; // target host; DNS/TLS not live
export const DEFAULT_TTL_SECONDS = 48 * 3600;
export const MAX_TTL_SECONDS = 7 * 24 * 3600;
export const PREVIEW_HEADERS = Object.freeze({
  'Cache-Control': 'private, no-store, max-age=0',
  'X-Robots-Tag': 'noindex, nofollow, noarchive',
  'Referrer-Policy': 'no-referrer',
});
export const PREVIEW_ROBOTS = 'User-agent: *\nDisallow: /';
const LINK_STATES = new Set(['preview_ready', 'needs_review', 'approved']);
const SCOPES = Object.freeze(['read:release', 'read:assets']);

export class PreviewError extends Error {
  constructor(status, code, message) {
    super(message || code);
    Object.assign(this, { name: 'PreviewError', status, code });
  }
}
const fail = (status, code, message) => { throw new PreviewError(status, code, message); };
const notFound = () => fail(404, 'not_found', 'Resource not found.');
const forbidden = () => fail(403, 'forbidden', 'This action is not allowed for your role.');
const checkId = (v, field) => {
  if (typeof v !== 'string' || !ID_RE.test(v)) fail(400, 'invalid_request', `Invalid ${field}`);
  return v;
};
const checkAssetPath = (v) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._/-]{0,255}$/.test(v) || v.includes('..') || v.includes('\\')) fail(400, 'invalid_request', 'Invalid asset_path');
  return v;
};
const toDate = (v) => {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) fail(500, 'invalid_clock', 'Invalid clock value');
  return d;
};
const iso = (v) => toDate(v).toISOString();
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sha256Hex(value) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
}
function newToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

// Memory adapter for tests/local use. D1 adapter must store only token_hash and enforce
// unique (site_id, token_hash), atomic revoked_at updates and indexed release/site lookups.
export function createMemoryPreviewStore({ releases = {}, memberships = {}, assets = {} } = {}) {
  const tokens = new Map(), releaseMap = new Map(), memberMap = new Map(Object.entries(memberships)), assetMap = new Map(Object.entries(assets));
  for (const [siteId, rows] of Object.entries(releases)) releaseMap.set(siteId, rows.map(clone));
  return {
    async membership(siteId, userId) { return memberMap.get(`${siteId}|${userId}`) || null; },
    async removeMember(siteId, userId) { memberMap.delete(`${siteId}|${userId}`); },
    async releases(siteId) { return clone(releaseMap.get(siteId) || []); },
    async saveToken(record) {
      if (tokens.has(record.token_hash)) fail(409, 'conflict', 'Token hash already exists.');
      tokens.set(record.token_hash, clone(record));
    },
    async tokenByHash(hash) { return clone(tokens.get(hash) || null); },
    async revokeToken(hash, at) {
      const row = tokens.get(hash);
      if (!row || row.revoked_at) return false;
      row.revoked_at = at;
      return true;
    },
    async revokeRelease(siteId, releaseId, at) {
      let count = 0;
      for (const row of tokens.values()) {
        if (row.site_id === siteId && row.release_id === releaseId && !row.revoked_at) {
          row.revoked_at = at;
          count += 1;
        }
      }
      return count;
    },
    async assets(siteId, releaseId) { return clone(assetMap.get(`${siteId}|${releaseId}`) || []); },
  };
}

export function createPreviewAccessService({ store, now = () => new Date() } = {}) {
  for (const name of ['membership', 'releases', 'saveToken', 'tokenByHash', 'revokeToken', 'revokeRelease', 'assets']) {
    if (!store || typeof store[name] !== 'function') fail(500, 'invalid_store', `store.${name} is required`);
  }
  const clock = () => toDate(now());
  async function requireRole(siteId, userId, roles) {
    checkId(siteId, 'site_id'); checkId(userId, 'user_id');
    const role = await store.membership(siteId, userId);
    if (!role) throw notFound();
    if (!roles.includes(role)) throw forbidden();
    return role;
  }
  async function getRelease(siteId, releaseId) {
    const rows = await store.releases(siteId);
    const release = rows.find((r) => r.release_id === releaseId);
    if (!release) throw notFound();
    return release;
  }
  function assertTokenShape(token) {
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) throw notFound();
  }
  async function loadValidToken(token, { siteId, actorUserId } = {}) {
    assertTokenShape(token);
    const hash = await sha256Hex(token);
    const record = await store.tokenByHash(hash);
    const date = clock();
    if (!record || record.revoked_at || !(new Date(record.expires_at).getTime() > date.getTime())) throw notFound();
    if (siteId !== undefined) {
      checkId(siteId, 'site_id');
      if (record.site_id !== siteId) throw notFound();
    }
    if (actorUserId !== undefined) {
      checkId(actorUserId, 'user_id');
      const role = await store.membership(record.site_id, actorUserId);
      if (!role) throw notFound();
    }
    const release = await getRelease(record.site_id, record.release_id);
    if (!LINK_STATES.has(release.status)) throw notFound();
    return { record, release, hash };
  }
  const baseView = (record, release, extra = {}) => ({
    mode: 'preview',
    is_public: false,
    requires_token: true,
    cacheable: false,
    indexable: false,
    cache_policy: 'no-store',
    cache_key: `preview|${record.site_id}|${record.release_id}|v${release.version_no}`,
    asset_prefix: `/p/${record.token_hash.slice(0, 8)}/assets/`,
    robots: PREVIEW_ROBOTS,
    headers: { ...PREVIEW_HEADERS },
    site_id: record.site_id,
    release_id: release.release_id,
    version_no: release.version_no,
    expires_at: record.expires_at,
    scopes: clone(record.scopes),
    ...extra,
  });

  return {
    async issuePreview({ userId, siteId, releaseId, ttlSeconds } = {}) {
      await requireRole(siteId, userId, ['owner', 'editor']);
      checkId(releaseId, 'release_id');
      const ttl = ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : ttlSeconds;
      if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > MAX_TTL_SECONDS) {
        fail(400, 'invalid_ttl', `ttlSeconds must be an integer between 1 and ${MAX_TTL_SECONDS}`);
      }
      const release = await getRelease(siteId, releaseId);
      if (!LINK_STATES.has(release.status)) fail(409, 'preview_not_ready', 'Preview is not ready for this release.');
      const token = newToken();
      const tokenHash = await sha256Hex(token);
      const date = clock();
      const expiresAt = new Date(date.getTime() + ttl * 1000).toISOString();
      await store.saveToken({
        token_hash: tokenHash, site_id: siteId, release_id: releaseId, created_by: userId,
        scopes: [...SCOPES], created_at: iso(date), expires_at: expiresAt, revoked_at: null,
      });
      return {
        mode: 'preview', requires_token: true, is_public: false, cacheable: false,
        release_id: releaseId, version_no: release.version_no,
        preview_url: PREVIEW_URL_BASE + token, expires_at: expiresAt,
      };
    },
    async resolvePreview({ token, siteId, actorUserId } = {}) {
      const { record, release } = await loadValidToken(token, { siteId, actorUserId });
      return baseView(record, release);
    },
    async resolvePreviewAsset({ token, siteId, actorUserId, assetPath } = {}) {
      const { record, release } = await loadValidToken(token, { siteId, actorUserId });
      if (!record.scopes.includes('read:assets')) fail(403, 'forbidden', 'Token does not allow asset reads.');
      checkAssetPath(assetPath);
      const rows = await store.assets(record.site_id, record.release_id);
      const asset = rows.find((a) => a.path === assetPath);
      if (!asset) throw notFound();
      return {
        ...baseView(record, release),
        asset_path: asset.path,
        content_type: asset.content_type || 'application/octet-stream',
        body: asset.body ?? '',
        headers: { ...PREVIEW_HEADERS, 'Content-Type': asset.content_type || 'application/octet-stream' },
      };
    },
    async revokePreview({ userId, siteId, token } = {}) {
      await requireRole(siteId, userId, ['owner', 'editor']);
      assertTokenShape(token);
      const hash = await sha256Hex(token);
      const record = await store.tokenByHash(hash);
      if (!record || record.site_id !== siteId) throw notFound();
      const revoked = await store.revokeToken(hash, iso(clock()));
      return { revoked, site_id: siteId, release_id: record.release_id };
    },
    async revokeReleasePreviews({ userId, siteId, releaseId } = {}) {
      await requireRole(siteId, userId, ['owner', 'editor']);
      checkId(releaseId, 'release_id');
      const release = await getRelease(siteId, releaseId);
      const count = await store.revokeRelease(siteId, releaseId, iso(clock()));
      return { site_id: siteId, release_id: releaseId, version_no: release.version_no, revoked_count: count };
    },
  };
}
