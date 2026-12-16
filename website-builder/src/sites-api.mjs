// Sites/pages/settings API v1 slice; tenant-scoped injected async store.
const U = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9-]{1,64}$/;
const TYPES = ['corporate', 'catalog', 'shop'];
const ST = ['draft', 'active', 'archived'];
const SEC = /^(token|secret|password|passwd|api_?key|private_?key|authorization)$/i;
const enc = new TextEncoder();
export const hashToken = async (t) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(t)))].map((x) => x.toString(16).padStart(2, '0')).join('');
export class ApiError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}
function scan(v, field) {
  if (!v || typeof v !== 'object') return;
  for (const [k, x] of Object.entries(v)) {
    if (SEC.test(k)) throw new ApiError(422, 'validation_failed', 'invalid', { fields: { [field]: 'secret-like key' } });
    if (x && typeof x === 'object') scan(x, field);
  }
}
export function createSitesApi({ store } = {}) {
  if (!store) throw new Error('store required');
  const sv = (s) => ({ id: s.id, name: s.name, site_type: s.site_type, public_slug: s.public_slug, status: s.status, created_at: s.created_at, updated_at: s.updated_at });
  const pv = (p) => ({ id: p.id, slug: p.slug, title: p.title, content_json: p.content_json, status: p.status, version: p.version, created_at: p.created_at, updated_at: p.updated_at });
  const J = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  const fail = (status, code, message, extra) => { throw new ApiError(status, code, message, extra); };
  const bad = (fields) => { if (Object.keys(fields).length) fail(422, 'validation_failed', 'invalid', { fields }); };
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const cookie = (req) => { const m = (req.headers.get('cookie') || '').match(/(?:^|; )mve_session=([^;]+)/); return m ? m[1] : null; };
  async function rj(req) {
    const text = await req.text();
    if (text.length > 65536) fail(400, 'invalid_request', 'invalid');
    if (!text) return {};
    let v; try { v = JSON.parse(text); } catch { fail(400, 'invalid_request', 'invalid'); }
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'invalid_request', 'invalid');
    return v;
  }
  async function so(req) {
    const t = cookie(req); if (!t) return null;
    const s = await store.getSession(await hashToken(t));
    if (!s || s.expires_at <= new Date().toISOString()) return null;
    const u = await store.getUser(s.user_id);
    return u ? { user: u, session: s } : null;
  }
  function ck(req, ctx) {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.get('x-csrf-token') !== ctx.session.csrf) fail(403, 'forbidden', 'forbidden');
  }
  async function mem(ctx, siteId, roles) {
    const site = await store.getSite(siteId), role = await store.membership(siteId, ctx.user.id);
    if (!site || !role) fail(404, 'not_found', 'not found');
    if (roles && !roles.includes(role)) fail(403, 'forbidden', 'forbidden');
    return site;
  }
  function pg(rows, url) {
    const raw = url.searchParams.get('limit'), limit = raw === null ? 20 : Number(raw);
    if (!Number.isInteger(limit) || limit < 1 || limit > 50) bad({ limit: '1..50' });
    let off = 0;
    const cur = url.searchParams.get('cursor');
    if (cur) { try { off = Number(JSON.parse(Buffer.from(cur, 'base64url').toString('utf8')).o); } catch { fail(400, 'invalid_request', 'invalid'); } if (!Number.isInteger(off) || off < 0) fail(400, 'invalid_request', 'invalid'); }
    const data = rows.slice(off, off + limit), more = off + limit < rows.length;
    return { data, page: { next_cursor: more ? Buffer.from(JSON.stringify({ o: off + limit })).toString('base64url') : null, has_more: more } };
  }
  function siteIn(b, partial = false) {
    const f = {}, name = str(b.name);
    if ((!partial || has(b, 'name')) && (name.length < 1 || name.length > 80)) f.name = '1..80';
    if (!partial && !TYPES.includes(b.site_type)) f.site_type = 'invalid';
    if (has(b, 'status') && !ST.includes(b.status)) f.status = 'invalid';
    bad(f);
    return { name, site_type: b.site_type, status: b.status };
  }
  function pageIn(b, partial = false) {
    const f = {}, slug = typeof b.slug === 'string' ? b.slug.trim() : b.slug, title = str(b.title);
    if ((!partial || has(b, 'slug')) && !SLUG.test(slug || '')) f.slug = 'invalid';
    if ((!partial || has(b, 'title')) && (title.length < 1 || title.length > 120)) f.title = 'invalid';
    if (!partial || has(b, 'content_json')) {
      if (!b.content_json || typeof b.content_json !== 'object' || Array.isArray(b.content_json)) f.content_json = 'object';
      else try { scan(b.content_json, 'content_json'); } catch (e) { Object.assign(f, e.extra?.fields || {}); }
    }
    if (has(b, 'status') && !['draft', 'published'].includes(b.status)) f.status = 'invalid';
    bad(f);
    return { slug, title, content_json: b.content_json, status: b.status };
  }
  async function hd(req) {
    const url = new URL(req.url), p = url.pathname.split('/').filter(Boolean);
    if (p[0] !== 'api' || p[1] !== 'v1') fail(404, 'not_found', 'not found');
    const r = p.slice(2), m = req.method, ctx = await so(req);
    if (!ctx) fail(401, 'unauthenticated', 'authentication required');
    if (r[0] !== 'sites') fail(404, 'not_found', 'not found');
    if (r.length === 1 && m === 'GET') return J(200, pg((await store.listSitesForUser(ctx.user.id)).map(sv), url));
    if (r.length === 1 && m === 'POST') {
      ck(req, ctx);
      const b = await rj(req), d = siteIn(b);
      const res = { site: sv(await store.createSite(ctx.user.id, d.name, d.site_type)) };
      return J(201, res);
    }
    const sid = r[1];
    if (!U.test(String(sid || ''))) fail(404, 'not_found', 'not found');
    if (['PATCH', 'PUT', 'POST', 'DELETE'].includes(m)) ck(req, ctx);
    if (r.length === 2 && m === 'GET') return J(200, { site: sv(await mem(ctx, sid)) });
    if (r.length === 2 && m === 'PATCH') {
      await mem(ctx, sid, ['owner', 'editor']);
      const b = await rj(req), d = siteIn(b, true), patch = {};
      if (has(b, 'name')) patch.name = d.name;
      if (has(b, 'status')) patch.status = d.status;
      const s = await store.updateSite(sid, patch);
      if (!s) fail(404, 'not_found', 'not found');
      return J(200, { site: sv(s) });
    }
    if (r.length === 2 && m === 'DELETE') {
      await mem(ctx, sid, ['owner']);
      if (!(await store.softDeleteSite(sid))) fail(404, 'not_found', 'not found');
      return J(204, undefined);
    }
    if (r.length === 3 && r[2] === 'settings') {
      const site = await mem(ctx, sid, m === 'PUT' ? ['owner', 'editor'] : null);
      if (m === 'GET') return J(200, { settings: await store.getSettings(site.id) });
      if (m === 'PUT') {
        const b = await rj(req), f = {};
        if (!b.settings_json || typeof b.settings_json !== 'object' || Array.isArray(b.settings_json)) f.settings_json = 'object';
        else try { scan(b.settings_json, 'settings_json'); } catch (e) { Object.assign(f, e.extra?.fields || {}); }
        bad(f);
        const cur = await store.getSettings(site.id);
        return J(200, { settings: await store.setSettings(site.id, b.settings_json, cur.version + 1) });
      }
    }
    if (r.length >= 3 && r[2] === 'pages') {
      const site = await mem(ctx, sid, m === 'GET' ? null : ['owner', 'editor']);
      if (r.length === 3 && m === 'GET') return J(200, pg((await store.listPages(site.id)).map(pv), url));
      if (r.length === 3 && m === 'POST') {
        const b = await rj(req), d = pageIn(b);
        if ((await store.listPages(site.id)).some((x) => x.slug === d.slug)) fail(409, 'conflict', 'conflict');
        return J(201, { page: pv(await store.createPage(site.id, d)) });
      }
      if (r.length === 4) {
        const pid = r[3];
        if (!U.test(String(pid || ''))) fail(404, 'not_found', 'not found');
        const ex = await store.getPage(site.id, pid);
        if (!ex) fail(404, 'not_found', 'not found');
        if (m === 'GET') return J(200, { page: pv(ex) });
        if (m === 'PATCH') {
          const b = await rj(req), d = pageIn(b, true), patch = {};
          if (has(b, 'slug')) { if ((await store.listPages(site.id)).some((x) => x.slug === d.slug && x.id !== pid)) fail(409, 'conflict', 'conflict'); patch.slug = d.slug; }
          if (has(b, 'title')) patch.title = d.title;
          if (has(b, 'content_json')) patch.content_json = d.content_json;
          if (has(b, 'status')) patch.status = d.status;
          const page = await store.updatePage(site.id, pid, patch);
          if (!page) fail(404, 'not_found', 'not found');
          return J(200, { page: pv(page) });
        }
        if (m === 'DELETE') { if (!(await store.softDeletePage(site.id, pid))) fail(404, 'not_found', 'not found'); return J(204, undefined); }
      }
    }
    fail(404, 'not_found', 'not found');
  }
  async function fetch(req) {
    try { return await hd(req); } catch (e) {
      if (e instanceof ApiError) {
        const error = { code: e.code, message: e.message, request_id: crypto.randomUUID() };
        if (e.extra?.fields) error.fields = e.extra.fields;
        return J(e.status, { error });
      }
      return J(500, { error: { code: 'internal_error', message: 'internal error', request_id: crypto.randomUUID() } });
    }
  }
  return { fetch, store };
}

