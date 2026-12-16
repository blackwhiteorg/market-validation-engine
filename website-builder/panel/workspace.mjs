const enc = new TextEncoder();
const PREVIEW_STATES = new Set(['working', 'building', 'preview_ready', 'needs_review', 'approved']);
const PREVIEW_LINK_STATES = new Set(['preview_ready', 'needs_review', 'approved']);
const PREVIEW_TTL_SECONDS = 48 * 3600;
export const PREVIEW_URL_BASE = 'https://sites.chabooksaz.ir/p/'; // target host per contract; DNS/TLS not live
export class WorkspaceError extends Error {
  constructor(status, code, message) {
    super(message || code);
    Object.assign(this, { name: 'WorkspaceError', status, code });
  }
}
export class ApprovalRequiredError extends WorkspaceError {
  constructor() {
    super(403, 'approval_required', 'Explicit site owner approval is required.');
    this.name = 'ApprovalRequiredError';
  }
}
const idCheck = (v, field) => {
  if (typeof v !== 'string' || !v || v.length > 128 || /[\u0000-\u001f\u007f]/.test(v)) throw new WorkspaceError(400, 'invalid_request', `Invalid ${field}`);
  return v;
};
const notFound = () => new WorkspaceError(404, 'not_found', 'Resource not found.');
const forbidden = () => new WorkspaceError(403, 'forbidden', 'This action is not allowed for your role.');
const toDate = (v) => {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) throw new WorkspaceError(500, 'invalid_clock', 'Invalid clock value');
  return d;
};
const iso = (v) => toDate(v).toISOString();
const clone = (v) => (v === undefined || v === null ? v : JSON.parse(JSON.stringify(v)));
const hex = (bytes) => [...new Uint8Array(bytes)].map((x) => x.toString(16).padStart(2, '0')).join('');
async function sha256Hex(value) {
  const bits = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return hex(bits);
}
function newPreviewToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return hex(bytes);
}
function sanitizeSettings(raw) {
  const out = {};
  for (const [key, value] of Object.entries(raw || {})) {
    if (/secret|token|password|passwd|api[_-]?key|authorization/i.test(key)) continue;
    out[key] = clone(value);
  }
  return out;
}
function releaseMeta(r) {
  return {
    release_id: r.release_id, version_no: r.version_no, status: r.status,
    published_at: r.published_at || null,
    mode: r.status === 'published' ? 'public' : PREVIEW_STATES.has(r.status) ? 'preview' : 'history',
    is_public: r.status === 'published',
    requires_token: r.status !== 'published',
  };
}
const sortReleases = (rows) => [...rows].sort((a, b) => (Number(b.version_no) || 0) - (Number(a.version_no) || 0) || String(b.release_id).localeCompare(String(a.release_id)));

export function createMemoryWorkspaceStore({ sites = [], memberships = {}, settings = {}, pages = {}, releases = [] } = {}) {
  const siteMap = new Map(sites.map((s) => [s.id, { ...s }]));
  const memberMap = new Map(Object.entries(memberships));
  const settingsMap = new Map(Object.entries(settings));
  const pageMap = new Map(Object.entries(pages));
  const releaseMap = new Map(Object.entries(releases));
  const previews = new Map();
  return {
    async listSitesForUser(userId) {
      const out = [];
      for (const [key, role] of memberMap) {
        if (!key.endsWith(`|${userId}`)) continue;
        const site = siteMap.get(key.slice(0, key.lastIndexOf('|')));
        if (site) out.push({ ...clone(site), role });
      }
      return out.sort((a, b) => String(a.id).localeCompare(String(b.id)));
    },
    async membership(siteId, userId) { return memberMap.get(`${siteId}|${userId}`) || null; },
    async site(siteId) { return clone(siteMap.get(siteId)); },
    async settings(siteId) { return clone(settingsMap.get(siteId) || {}); },
    async pages(siteId) { return clone(pageMap.get(siteId) || []); },
    async releases(siteId) { return clone(releaseMap.get(siteId) || []); },
    async savePreview(record) { previews.set(record.token_hash, clone(record)); },
    async previewByHash(hash) { return clone(previews.get(hash)); },
  };
}

export function createWorkspaceService({ store, now = () => new Date() } = {}) {
  for (const name of ['listSitesForUser', 'membership', 'site', 'settings', 'pages', 'releases', 'savePreview', 'previewByHash']) {
    if (!store || typeof store[name] !== 'function') throw new WorkspaceError(500, 'invalid_store', `store.${name} is required`);
  }
  const clock = () => toDate(now());
  async function requireMember(siteId, userId) {
    const role = await store.membership(siteId, userId);
    const site = await store.site(siteId);
    if (!site || !role) throw notFound();
    return { site, role };
  }
  async function findRelease(siteId, releaseId) {
    const rows = await store.releases(siteId);
    const release = rows.find((r) => r.release_id === releaseId);
    if (!release) throw notFound();
    return release;
  }
  return {
    async listSites(userId) {
      idCheck(userId, 'user_id');
      const rows = await store.listSitesForUser(userId);
      return rows.map((s) => ({ id: s.id, name: s.name, site_type: s.site_type, status: s.status, role: s.role }));
    },
    async getWorkspace({ userId, siteId }) {
      idCheck(userId, 'user_id'); idCheck(siteId, 'site_id');
      const { site } = await requireMember(siteId, userId);
      const rels = sortReleases(await store.releases(siteId));
      const rawPages = await store.pages(siteId);
      const nav = [...rawPages].sort((a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || String(a.slug).localeCompare(String(b.slug)));
      const history = rels.map(releaseMeta);
      const publicRow = rels.find((r) => r.status === 'published') || null;
      const previewRow = rels.find((r) => PREVIEW_STATES.has(r.status)) || null;
      return {
        site: { id: site.id, name: site.name, site_type: site.site_type, status: site.status },
        settings: { values: sanitizeSettings(await store.settings(siteId)) },
        pages: nav.map((p) => ({ id: p.id, slug: p.slug, title: p.title, status: p.status, order: p.order ?? null })),
        public_release: publicRow ? { ...releaseMeta(publicRow), requires_token: false, is_public: true } : null,
        preview_release: previewRow ? { ...releaseMeta(previewRow), requires_token: true, is_public: false } : null,
        history,
      };
    },
    async createPreviewLink({ userId, siteId, releaseId }) {
      idCheck(userId, 'user_id'); idCheck(siteId, 'site_id'); idCheck(releaseId, 'release_id');
      const { role } = await requireMember(siteId, userId);
      if (role !== 'owner' && role !== 'editor') throw forbidden();
      const release = await findRelease(siteId, releaseId);
      if (!PREVIEW_LINK_STATES.has(release.status)) throw new WorkspaceError(409, 'preview_not_ready', 'Preview is not ready for this release.');
      const token = newPreviewToken();
      const tokenHash = await sha256Hex(token);
      const date = clock();
      const expiresAt = new Date(date.getTime() + PREVIEW_TTL_SECONDS * 1000).toISOString();
      await store.savePreview({ token_hash: tokenHash, site_id: siteId, release_id: releaseId, scopes: ['read:release'], expires_at: expiresAt, revoked_at: null });
      return { mode: 'preview', requires_token: true, release_id: releaseId, version_no: release.version_no, preview_url: PREVIEW_URL_BASE + token, expires_at: expiresAt };
    },
    async resolvePreview({ token, siteId } = {}) {
      if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw notFound();
      const record = await store.previewByHash(await sha256Hex(token));
      if (!record || record.revoked_at || !(iso(record.expires_at) > iso(clock()))) throw notFound();
      if (siteId !== undefined && record.site_id !== siteId) throw notFound();
      const release = (await store.releases(record.site_id)).find((r) => r.release_id === record.release_id);
      if (!release) throw notFound();
      return {
        mode: 'preview', requires_token: true, site_id: record.site_id,
        release_id: release.release_id, version_no: release.version_no,
        expires_at: record.expires_at, scopes: clone(record.scopes),
      };
    },
    async preparePublishRequest({ userId, siteId, releaseId, approved }) {
      idCheck(userId, 'user_id'); idCheck(siteId, 'site_id'); idCheck(releaseId, 'release_id');
      const { role } = await requireMember(siteId, userId);
      if (role !== 'owner') throw forbidden();
      const release = await findRelease(siteId, releaseId);
      if (approved !== true) throw new ApprovalRequiredError();
      if (release.status !== 'approved') throw new WorkspaceError(409, 'release_not_approved', 'Release must be approved before publishing.');
      if (release.approved_content_hash && release.content_hash && release.approved_content_hash !== release.content_hash) throw new WorkspaceError(409, 'approval_stale', 'Release changed after approval.');
      return {
        type: 'publish_request', site_id: siteId, release_id: releaseId, version_no: release.version_no,
        content_hash: release.content_hash || null, approved_by: userId, approved: true, auto_execute: false,
      };
    },
    async prepareRollbackRequest({ userId, siteId, releaseId, approved }) {
      idCheck(userId, 'user_id'); idCheck(siteId, 'site_id'); idCheck(releaseId, 'release_id');
      const { role } = await requireMember(siteId, userId);
      if (role !== 'owner') throw forbidden();
      const release = await findRelease(siteId, releaseId);
      if (approved !== true) throw new ApprovalRequiredError();
      if (!['superseded', 'rolled_back'].includes(release.status) || !release.published_at) throw new WorkspaceError(409, 'rollback_not_allowed', 'Rollback requires a previously published release.');
      return {
        type: 'rollback_request', site_id: siteId, release_id: releaseId, version_no: release.version_no,
        rollback_of_release_id: release.release_id, approved_by: userId, approved: true, auto_execute: false,
      };
    },
  };
}

