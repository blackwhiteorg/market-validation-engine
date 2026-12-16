// Durable D1 repository adapter for the website-builder core store.
// Implements the same method surface as src/store.mjs (memory adapter); methods are async
// because Cloudflare D1 bindings are async. createApp awaits every store call.
// Tenant isolation: every site-scoped query filters by site_id; foreign keys are site-scoped.
const uid = () => crypto.randomUUID();
const iso = () => new Date().toISOString();
const clone = (o) => (o ? JSON.parse(JSON.stringify(o)) : null);
const parseJson = (v, fallback) => {
 if (typeof v !== 'string') return v ?? fallback;
 try { return JSON.parse(v); } catch { return fallback; }
};
const SITE_TYPES = ['corporate', 'catalog', 'shop'];
const STATUSES = ['draft', 'active', 'archived'];
const ROLES = ['owner', 'editor', 'viewer'];

export function createD1Store({ db, now = () => new Date().toISOString(), newId = uid } = {}) {
 if (!db || typeof db.prepare !== 'function') throw new Error('db required');
 if (typeof db.batch !== 'function') throw new Error('db.batch required for transactional writes');
 const ts = () => (typeof now === 'function' ? now() : now);
 const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
 const first = (sql, ...args) => db.prepare(sql).bind(...args).first();
 const all = async (sql, ...args) => (await db.prepare(sql).bind(...args).all()).results || [];
 const userView = (u) => (u ? { id: u.id, email: u.email, ...(u.display_name != null ? { display_name: u.display_name } : {}), created_at: u.created_at } : null);
 const siteView = (s) => (s && !s.deleted_at ? clone(s) : null);
 const pageRow = (p) => (p ? { id: p.id, site_id: p.site_id, slug: p.slug, title: p.title, content_json: parseJson(p.content_json, {}), status: p.status, version: p.version, created_at: p.created_at, updated_at: p.updated_at, deleted_at: p.deleted_at || null } : null);
 const requireSiteScope = (siteId) => { if (typeof siteId !== 'string' || !siteId) throw new Error('site_id required'); };

 const getSite = async (siteId) => {
  if (!siteId) return null;
  const s = await first('SELECT id, name, site_type, public_slug, status, created_at, updated_at, deleted_at FROM sites WHERE id = ?1 AND deleted_at IS NULL', siteId);
  return s ? clone(s) : null;
 };
 return {
  db,
  async findUserByEmail(email) {
   const u = await first('SELECT id, email, display_name, password_hash, created_at FROM users WHERE email = ?1 COLLATE NOCASE', String(email || '').toLowerCase());
   return u ? { ...userView(u), password_hash: u.password_hash } : null;
  },
  async getUser(id) {
   const u = await first('SELECT id, email, display_name, password_hash, created_at FROM users WHERE id = ?1', id);
   return u ? { ...userView(u), password_hash: u.password_hash } : null;
  },
  async createUser(email, hash) {
   const u = { id: newId(), email: String(email || '').toLowerCase(), display_name: null, password_hash: hash, created_at: ts() };
   await run('INSERT INTO users (id, email, display_name, password_hash, created_at) VALUES (?1, ?2, ?3, ?4, ?5)', u.id, u.email, u.display_name, u.password_hash, u.created_at);
   return Promise.resolve(u);
  },
  async createSession(tokenHash, userId, csrf, expiresAt) {
   await run('INSERT INTO sessions (token_hash, user_id, csrf, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5)', tokenHash, userId, csrf, expiresAt, ts());
  },
  async getSession(tokenHash) {
   const s = await first('SELECT user_id, csrf, expires_at FROM sessions WHERE token_hash = ?1', tokenHash);
   return s ? { user_id: s.user_id, csrf: s.csrf, expires_at: s.expires_at } : null;
  },
  async deleteSession(tokenHash) {
   await run('DELETE FROM sessions WHERE token_hash = ?1', tokenHash);
   return true;
  },
  // Site creation is one atomic D1 batch: site + owner membership + settings + home page.
  async createSite(ownerId, name, siteType) {
   if (!SITE_TYPES.includes(siteType)) throw new Error('invalid site_type');
   const t = ts();
   const site = { id: newId(), name, site_type: siteType, public_slug: 'site-' + newId().replace(/-/g, '').slice(0, 8), status: 'draft', created_at: t, updated_at: t, deleted_at: null };
   const page = { id: newId(), site_id: site.id, slug: 'home', title: name, content_json: '{}', status: 'draft', version: 1, created_at: t, updated_at: t };
   await db.batch([
    db.prepare('INSERT INTO sites (id, public_slug, name, site_type, status, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)').bind(site.id, site.public_slug, site.name, site.site_type, site.status, t, t),
    db.prepare('INSERT INTO site_members (site_id, user_id, role, status, created_at) VALUES (?1, ?2, ?3, ?4, ?5)').bind(site.id, ownerId, 'owner', 'active', t),
    db.prepare('INSERT INTO site_settings (site_id, settings_json, version, updated_at) VALUES (?1, ?2, ?3, ?4)').bind(site.id, '{}', 1, t),
    db.prepare('INSERT INTO site_pages (id, site_id, slug, title, content_json, status, version, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)').bind(page.id, page.site_id, page.slug, page.title, page.content_json, page.status, page.version, t, t),
   ]);
   return clone(site);
  },
  async listSitesForUser(userId) {
   const rows = await all('SELECT s.id, s.name, s.site_type, s.public_slug, s.status, s.created_at, s.updated_at, s.deleted_at, m.role FROM site_members m JOIN sites s ON s.id = m.site_id WHERE m.user_id = ?1 AND m.status = \'active\' AND m.deleted_at IS NULL AND s.deleted_at IS NULL ORDER BY s.created_at DESC, s.id DESC', userId);
   return rows.map((r) => ({ ...siteView(r), role: r.role }));
  },
  async membership(siteId, userId) {
   if (!siteId || !userId) return null;
   const m = await first('SELECT role FROM site_members WHERE site_id = ?1 AND user_id = ?2 AND status = \'active\' AND deleted_at IS NULL', siteId, userId);
   return m ? m.role : null;
  },
  async addMember(siteId, userId, role) {
   requireSiteScope(siteId);
   if (!ROLES.includes(role)) throw new Error('invalid role');
   const t = ts();
   await run('INSERT INTO site_members (site_id, user_id, role, status, created_at) VALUES (?1, ?2, ?3, \'active\', ?4) ON CONFLICT(site_id, user_id) DO UPDATE SET role = excluded.role, status = \'active\', deleted_at = NULL', siteId, userId, role, t);
  },
  getSite,
  async updateSite(siteId, patch) {
   requireSiteScope(siteId);
   const sets = [], args = [];
   if ('name' in patch) { sets.push('name = ?' + (args.length + 1)); args.push(patch.name); }
   if ('status' in patch) {
    if (!STATUSES.includes(patch.status)) throw new Error('invalid status');
    sets.push('status = ?' + (args.length + 1)); args.push(patch.status);
   }
   sets.push('updated_at = ?' + (args.length + 1)); args.push(ts());
   const sql = 'UPDATE sites SET ' + sets.join(', ') + ' WHERE id = ?' + (args.length + 1) + ' AND deleted_at IS NULL';
   const r = await db.prepare(sql).bind(...args, siteId).run();
   if (!r || !r.meta || r.meta.changes === 0) return null;
   return getSite(siteId);
  },
  async softDeleteSite(siteId) {
   requireSiteScope(siteId);
   const t = ts();
   const r = await run('UPDATE sites SET deleted_at = ?1, updated_at = ?1 WHERE id = ?2 AND deleted_at IS NULL', t, siteId);
   return !!(r && r.meta && r.meta.changes > 0);
  },
  async getIdem(scope, key) {
   const r = await first('SELECT request_hash, response_json, site_id, created_at FROM idempotency_keys WHERE scope = ?1 AND key = ?2', scope, key);
   return r ? { request_hash: r.request_hash, response: parseJson(r.response_json, null), site_id: r.site_id || null, created_at: r.created_at } : null;
  },
  async putIdem(scope, key, hash, response, siteId = null) {
   const site = siteId || (typeof scope === 'string' && scope.startsWith('site:') ? scope.slice(5) : null);
   if (typeof scope === 'string' && scope.startsWith('site:') && siteId && siteId !== scope.slice(5)) throw new Error('site_id does not match scope');
   await run('INSERT INTO idempotency_keys (scope, key, site_id, request_hash, response_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6) ON CONFLICT(scope, key) DO NOTHING', scope, key, site, hash, JSON.stringify(response), ts());
  },
  // Extra read helpers for site-scoped records (all filtered by site_id).
  async getSettings(siteId) {
   requireSiteScope(siteId);
   const r = await first('SELECT site_id, settings_json, version, updated_at FROM site_settings WHERE site_id = ?1', siteId);
   return r ? { site_id: r.site_id, settings_json: parseJson(r.settings_json, {}), version: r.version, updated_at: r.updated_at } : null;
  },
  async getPage(siteId, slug) {
   requireSiteScope(siteId);
   const r = await first('SELECT id, site_id, slug, title, content_json, status, version, created_at, updated_at, deleted_at FROM site_pages WHERE site_id = ?1 AND slug = ?2 AND deleted_at IS NULL', siteId, slug);
   return pageRow(r);
  },
  async listPages(siteId) {
   requireSiteScope(siteId);
   const rows = await all('SELECT id, site_id, slug, title, content_json, status, version, created_at, updated_at, deleted_at FROM site_pages WHERE site_id = ?1 AND deleted_at IS NULL ORDER BY updated_at DESC, id DESC', siteId);
   return rows.map(pageRow);
  },
 };
}
