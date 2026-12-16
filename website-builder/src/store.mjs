// In-memory repository adapter (tests/local). Same method surface a D1 adapter must implement.
const uid = () => crypto.randomUUID();
const iso = () => new Date().toISOString();
const k = (s, i) => s + '|' + i;
const cp = (o) => (o ? { ...o } : null);
export function createStore() {
 const db = { users: new Map(), emails: new Map(), sessions: new Map(), sites: new Map(), members: new Map(), settings: new Map(), pages: new Map(), idem: new Map() };
 return {
  db,
  findUserByEmail: (email) => cp(db.users.get(db.emails.get(email))),
  getUser: (id) => cp(db.users.get(id)),
  createUser(email, hash) { const u = { id: uid(), email, password_hash: hash, created_at: iso() }; db.users.set(u.id, u); db.emails.set(email, u.id); return cp(u); },
  createSession(tokenHash, userId, csrf, expiresAt) { db.sessions.set(tokenHash, { user_id: userId, csrf, expires_at: expiresAt }); },
  getSession: (tokenHash) => cp(db.sessions.get(tokenHash)),
  deleteSession: (tokenHash) => db.sessions.delete(tokenHash),
  createSite(ownerId, name, siteType) {
   const t = iso();
   const site = { id: uid(), name, site_type: siteType, public_slug: 'site-' + uid().slice(0, 8), status: 'draft', created_at: t, updated_at: t, deleted_at: null };
   db.sites.set(site.id, site);
   db.members.set(k(site.id, ownerId), { role: 'owner', created_at: t });
   db.settings.set(site.id, { settings_json: {}, version: 1, updated_at: t });
   db.pages.set(k(site.id, 'home'), { id: uid(), site_id: site.id, slug: 'home', title: name, content_json: {}, status: 'draft', version: 1, created_at: t, updated_at: t, deleted_at: null });
   return cp(site);
  },
  listSitesForUser(userId) {
   const out = [];
   for (const [key, m] of db.members) {
    if (!key.endsWith('|' + userId)) continue;
    const s = db.sites.get(key.split('|')[0]);
    if (s && !s.deleted_at) out.push({ ...s, role: m.role });
   }
   return out.sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id));
  },
  membership: (siteId, userId) => { const m = db.members.get(k(siteId, userId)); return m ? m.role : null; },
  addMember: (siteId, userId, role) => db.members.set(k(siteId, userId), { role, created_at: iso() }),
  getSite: (siteId) => { const s = db.sites.get(siteId); return s && !s.deleted_at ? cp(s) : null; },
  updateSite(siteId, patch) { const s = db.sites.get(siteId); if (!s || s.deleted_at) return null; Object.assign(s, patch, { updated_at: iso() }); return cp(s); },
  softDeleteSite(siteId) { const s = db.sites.get(siteId); if (!s || s.deleted_at) return false; s.deleted_at = iso(); s.updated_at = s.deleted_at; return true; },
  getIdem: (scope, key) => cp(db.idem.get(scope + '#' + key)),
  putIdem: (scope, key, hash, response) => db.idem.set(scope + '#' + key, { request_hash: hash, response, created_at: iso() }),
 };
}
