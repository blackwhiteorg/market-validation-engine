// Immutable release snapshot service (docs/website-builder-release-protocol.md, multitenant-data-model).
// Builds a content-addressed snapshot per site/task. Building never writes the live pointer; only an
// explicit activation step outside this service (owner approval) may change it. No network or token.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const KEY_RE = /^[a-z0-9_-]{1,64}$/;
const SHA_RE = /^[a-f0-9]{64}$/;
const SECRET_KEY = /^(token|secret|password|passwd|api_?key|private_?key|authorization)$/i;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (value) => hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
const clone = (value) => JSON.parse(JSON.stringify(value));
export class ReleaseError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const fail = (status, code, message) => { throw new ReleaseError(status, code, message); };

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

export function canonicalJson(value) {
  if (value === null || value === undefined) return 'null';
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (typeof value === 'object') {
    return '{' + Object.keys(value).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function scanSecrets(value, seen = new WeakSet()) {
  if (!value || typeof value !== 'object') return;
  if (seen.has(value)) fail(422, 'validation_failed', 'circular content');
  seen.add(value);
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) fail(422, 'validation_failed', 'secret-like key not allowed');
    scanSecrets(child, seen);
  }
  seen.delete(value);
}

function normalizeContent(content) {
  if (!content || typeof content !== 'object' || Array.isArray(content)) fail(422, 'validation_failed', 'content must be an object');
  scanSecrets(content);
  if (!Array.isArray(content.pages) || content.pages.length === 0) fail(422, 'validation_failed', 'pages required');
  const slugs = new Set();
  const pages = content.pages.map((page) => {
    if (!page || typeof page !== 'object' || Array.isArray(page)) fail(422, 'validation_failed', 'invalid page');
    const slug = typeof page.slug === 'string' ? page.slug.trim() : '';
    if (!SLUG_RE.test(slug) || slugs.has(slug)) fail(422, 'validation_failed', 'invalid or duplicate slug');
    slugs.add(slug);
    const title = typeof page.title === 'string' ? page.title.trim() : '';
    if (!title || title.length > 120) fail(422, 'validation_failed', 'invalid page title');
    const body = page.content_json ?? {};
    if (!body || typeof body !== 'object' || Array.isArray(body)) fail(422, 'validation_failed', 'invalid page content');
    return { slug, title, content_json: clone(body) };
  }).sort((a, b) => a.slug.localeCompare(b.slug));
  const settings = content.settings ?? {};
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) fail(422, 'validation_failed', 'invalid settings');
  const modules = (Array.isArray(content.modules) ? content.modules : []).map((mod) => {
    if (!mod || typeof mod !== 'object' || !KEY_RE.test(String(mod.module_key || ''))) fail(422, 'validation_failed', 'invalid module');
    const config = mod.config_json ?? {};
    if (!config || typeof config !== 'object' || Array.isArray(config)) fail(422, 'validation_failed', 'invalid module config');
    return { module_key: String(mod.module_key), enabled: Boolean(mod.enabled), config_json: clone(config) };
  }).sort((a, b) => a.module_key.localeCompare(b.module_key));
  const media = (Array.isArray(content.media) ? content.media : []).map((item) => {
    if (!item || typeof item !== 'object' || typeof item.media_id !== 'string' || !item.media_id) fail(422, 'validation_failed', 'invalid media ref');
    if (typeof item.sha256 !== 'string' || !SHA_RE.test(item.sha256)) fail(422, 'validation_failed', 'invalid media sha256');
    return { media_id: item.media_id, sha256: item.sha256 };
  }).sort((a, b) => a.media_id.localeCompare(b.media_id));
  try {
    return clone({ pages, settings, modules, media });
  } catch {
    fail(422, 'validation_failed', 'content must be JSON serializable');
  }
}

export function createMemoryReleaseStore() {
  const releases = new Map();
  const versions = new Map();
  const live = new Map();
  const events = [];
  const rkey = (siteId, releaseId) => siteId + '|' + releaseId;
  const vkey = (siteId, versionNo) => siteId + '|' + versionNo;
  const byVersion = new Map();
  return {
    releases, events, live,
    async nextVersionNo(siteId) {
      const next = (versions.get(siteId) || 0) + 1;
      versions.set(siteId, next);
      return next;
    },
    async saveRelease(release) {
      const rk = rkey(release.site_id, release.id);
      const vk = vkey(release.site_id, release.version_no);
      if (releases.has(rk) || byVersion.has(vk)) fail(409, 'conflict', 'release already exists');
      releases.set(rk, release);
      byVersion.set(vk, release.id);
      return clone(release);
    },
    async updateRelease(siteId, releaseId, patch) {
      const current = releases.get(rkey(siteId, releaseId));
      if (!current) fail(404, 'not_found', 'release not found');
      for (const immutable of ['id', 'site_id', 'version_no', 'content_hash', 'snapshot_json', 'task_id']) {
        if (Object.prototype.hasOwnProperty.call(patch, immutable)) fail(500, 'internal_error', 'immutable field');
      }
      Object.assign(current, patch);
      return clone(current);
    },
    async getRelease(siteId, releaseId) {
      const found = releases.get(rkey(siteId, releaseId));
      return found ? clone(found) : null;
    },
    async listReleases(siteId) {
      return [...releases.values()].filter((r) => r.site_id === siteId).sort((a, b) => a.version_no - b.version_no).map(clone);
    },
    async setLivePointer(siteId, releaseId) {
      const release = releases.get(rkey(siteId, releaseId));
      if (!release || release.site_id !== siteId) fail(404, 'not_found', 'release not found');
      if (!['preview_ready', 'published'].includes(release.status)) fail(409, 'conflict', 'release not ready');
      live.set(siteId, releaseId);
      return releaseId;
    },
    async getLivePointer(siteId) {
      return live.get(siteId) || null;
    },
    async appendEvent(event) {
      events.push(clone(event));
    },
  };
}

export function createReleaseService({ store, now = () => new Date(), buildArtifact = async () => {} } = {}) {
  if (!store) fail(500, 'internal_error', 'store is required');

  async function buildRelease({ site_id, task_id, content, build } = {}) {
    if (!UUID_RE.test(String(site_id || ''))) fail(422, 'validation_failed', 'valid site_id required');
    const taskId = typeof task_id === 'string' ? task_id.trim() : '';
    if (!taskId || taskId.length > 128) fail(422, 'validation_failed', 'valid task_id required');
    const normalized = normalizeContent(content);
    const canonical = canonicalJson(normalized);
    const contentHash = await sha256(canonical);
    const versionNo = await store.nextVersionNo(site_id);
    const releaseId = crypto.randomUUID();
    const createdAt = now().toISOString();
    const release = {
      id: releaseId,
      site_id,
      version_no: versionNo,
      task_id: taskId,
      status: 'working',
      content_hash: contentHash,
      snapshot_json: deepFreeze(clone(normalized)),
      created_at: createdAt,
      built_at: null,
      error_code: null,
    };
    await store.saveRelease(release);
    const builder = typeof build === 'function' ? build : buildArtifact;
    try {
      await builder({
        site_id,
        release_id: releaseId,
        version_no: versionNo,
        content_hash: contentHash,
        snapshot: clone(normalized),
      });
    } catch {
      await store.updateRelease(site_id, releaseId, { status: 'working', error_code: 'build_failed' });
      await store.appendEvent({
        site_id,
        release_id: releaseId,
        event_type: 'release.build_failed',
        payload_redacted: { site_id, release_id: releaseId, version_no: versionNo, error_code: 'build_failed' },
        created_at: now().toISOString(),
      });
      fail(422, 'build_failed', 'release build failed');
    }
    const built = await store.updateRelease(site_id, releaseId, {
      status: 'preview_ready',
      built_at: now().toISOString(),
      error_code: null,
    });
    await store.appendEvent({
      site_id,
      release_id: releaseId,
      event_type: 'release.built',
      payload_redacted: { site_id, release_id: releaseId, version_no: versionNo, content_hash: contentHash, task_id: taskId },
      created_at: built.built_at,
    });
    return built;
  }

  async function getRelease(site_id, release_id) {
    if (!UUID_RE.test(String(site_id || ''))) fail(404, 'not_found', 'release not found');
    const release = await store.getRelease(site_id, release_id);
    if (!release || release.site_id !== site_id) fail(404, 'not_found', 'release not found');
    return release;
  }

  async function getLive(site_id) {
    const pointer = await store.getLivePointer(site_id);
    if (!pointer) return null;
    return getRelease(site_id, pointer);
  }

  async function listTaskReleases(site_id, task_id) {
    if (!UUID_RE.test(String(site_id || ''))) fail(404, 'not_found', 'task releases not found');
    const all = await store.listReleases(site_id);
    return all.filter((r) => r.site_id === site_id && r.task_id === task_id);
  }

  return { buildRelease, getRelease, getLive, listTaskReleases };
}
