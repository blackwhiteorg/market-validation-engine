// Website-builder API v1 core slice (docs/website-builder-api-contract.md).
// Security: user_id/site_id come from the session and membership lookup, never from the request body.
// Non-members get 404 for site-scoped resources (no existence leak); members without the role get 403.
// All store calls are awaited so both the in-memory store and the durable D1 store work.
import { createStore } from './store.mjs';
import { createTaskRequestService, createTaskHistoryHandler } from '../api/task-request-history.js';
import { createReleaseService } from './release-service.mjs';
import { createPublishService } from './publish-service.mjs';
import { createRollbackService } from './rollback-service.mjs';
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (s) => hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const TYPES = ['corporate', 'catalog', 'shop'];
const STATUSES = ['draft', 'active', 'archived'];
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const SESSION_S = 86400;
class HttpError extends Error { constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; } }
async function hashPassword(password, salt) {
 const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
 const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 10000 }, key, 256);
 return salt + ':' + hex(bits);
}
export function createApp({ store = createStore(), now = () => new Date(), taskService } = {}) {
 const rnd = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
 const J = (status, body, headers = {}) => {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8' });
  for (const [k, v] of Object.entries(headers)) {
   if (Array.isArray(v)) { for (const item of v) h.append(k, item); } else h.set(k, v);
  }
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: h });
 };
 const tasks = taskService || createTaskRequestService({
  getMembership: (siteId, userId) => store.membership(siteId, userId),
  now: () => now().toISOString(),
 });
 const handleTasks = createTaskHistoryHandler(tasks);
 let releaseServices=null;const releaseSvcs=()=>releaseServices||(releaseServices={rls:createReleaseService({store,now}),pub:createPublishService({store,now}),rbk:createRollbackService({store,now})});
 const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };
 const bad = (fields) => { if (Object.keys(fields).length) fail(422, 'validation_failed', 'invalid fields', { fields }); };
 const str = (v) => (typeof v === 'string' ? v.trim() : '');
 const cookieOf = (req) => { const m = (req.headers.get('cookie') || '').match(/(?:^|; )mve_session=([^;]+)/); return m ? m[1] : null; };
 const cookie = (token, maxAge) => 'mve_session=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + maxAge;
 const csrfCookie = (token, maxAge) => 'mve_csrf=' + token + '; Secure; SameSite=Lax; Path=/; Max-Age=' + maxAge;
 const siteView = (s) => ({ id: s.id, name: s.name, site_type: s.site_type, public_slug: s.public_slug, status: s.status, created_at: s.created_at, updated_at: s.updated_at });
 async function readJson(req) {
  const text = await req.text();
  if (text.length > 65536) fail(400, 'invalid_request', 'body too large');
  if (!text) return {};
  let v;
  try { v = JSON.parse(text); } catch { fail(400, 'invalid_request', 'invalid JSON body'); }
  if (!v || typeof v !== 'object' || Array.isArray(v)) fail(400, 'invalid_request', 'JSON object required');
  return v;
 }
 async function sessionOf(req) {
  const token = cookieOf(req);
  if (!token) return null;
  const s = await store.getSession(await sha256(token));
  if (!s || s.expires_at <= now().toISOString()) return null;
  const user = await store.getUser(s.user_id);
  return user ? { user, session: s } : null;
 }
 const needUser = (ctx) => { if (!ctx) fail(401, 'unauthenticated', 'authentication required'); return ctx; };
 const needCsrf = (req, ctx) => { if (req.method !== 'GET' && req.method !== 'HEAD' && req.headers.get('x-csrf-token') !== ctx.session.csrf) fail(403, 'forbidden', 'invalid csrf token'); };
 async function needSite(ctx, siteId, roles) {
  const role = await store.membership(siteId, ctx.user.id);
  const site = await store.getSite(siteId);
  if (!site || !role) fail(404, 'not_found', 'resource not found');
  if (roles && !roles.includes(role)) fail(403, 'forbidden', 'role not allowed');
  return site;
 }
 async function issueSession(user) {
  const token = rnd(), csrf = rnd(16);
  await store.createSession(await sha256(token), user.id, csrf, new Date(now().getTime() + SESSION_S * 1000).toISOString());
  return { 'set-cookie': [cookie(token, SESSION_S), csrfCookie(csrf, SESSION_S)], 'x-csrf-token': csrf };
 }
 async function handle(req, requestId) {
  const parts = new URL(req.url).pathname.split('/').filter(Boolean);
  if (parts[0] !== 'api' || parts[1] !== 'v1') fail(404, 'not_found', 'route not found');
  const r = parts.slice(2), m = req.method, ctx = await sessionOf(req);
  if (r[0] === 'auth') {
   if (r[1] === 'signup' && m === 'POST') {
    const b = await readJson(req), email = str(b.email).toLowerCase(), fields = {};
    if (!EMAIL.test(email)) fields.email = 'invalid';
    if (typeof b.password !== 'string' || b.password.length < 8) fields.password = 'min 8 characters';
    bad(fields);
    if (await store.findUserByEmail(email)) fail(409, 'conflict', 'email already registered');
    const user = await store.createUser(email, await hashPassword(b.password, rnd(16)));
    return J(201, { user: { id: user.id, email: user.email, created_at: user.created_at } }, await issueSession(user));
   }
   if (r[1] === 'login' && m === 'POST') {
    const b = await readJson(req), email = str(b.email).toLowerCase();
    const user = email ? await store.findUserByEmail(email) : null;
    const [salt, hash] = (user ? user.password_hash : 'x:y').split(':');
    const cand = await hashPassword(typeof b.password === 'string' ? b.password : '', salt || 'x');
    if (!user || cand.split(':')[1] !== hash) fail(401, 'unauthenticated', 'invalid credentials');
    return J(200, { user: { id: user.id, email: user.email, created_at: user.created_at } }, await issueSession(user));
   }
   if (r[1] === 'logout' && m === 'POST') {
    const u = needUser(ctx); needCsrf(req, u);
    const token = cookieOf(req);
    if (token) await store.deleteSession(await sha256(token));
    return J(204, undefined, { 'set-cookie': [cookie('', 0), csrfCookie('', 0)] });
   }
   if (r[1] === 'session' && m === 'GET') return J(200, ctx ? { authenticated: true, user: { id: ctx.user.id, email: ctx.user.email } } : { authenticated: false });
  }
  if (r[0] === 'sites') {
   const u = needUser(ctx);
   if (r.length >= 3 && (r[2] === 'requests' || r[2] === 'tasks')) {
    if (m === 'POST') needCsrf(req, u);
    const url = new URL(req.url);
    const out = await handleTasks({
     method: m,
     path: url.pathname + url.search,
     headers: { ...Object.fromEntries(req.headers.entries()), 'x-request-id': requestId },
     body: m === 'POST' ? await readJson(req) : undefined,
     session: { user_id: u.user.id },
    });
    return J(out.status, out.body);
   }
   if (r.length === 1 && m === 'GET') return J(200, { data: (await store.listSitesForUser(u.user.id)).map((s) => ({ ...siteView(s), role: s.role })), page: { next_cursor: null, has_more: false } });
   if (r.length === 1 && m === 'POST') {
    needCsrf(req, u);
    const b = await readJson(req), name = str(b.name), fields = {};
    if (name.length < 1 || name.length > 80) fields.name = '1..80 characters';
    if (!TYPES.includes(b.site_type)) fields.site_type = 'must be corporate, catalog or shop';
    bad(fields);
    const key = req.headers.get('idempotency-key'), scope = 'user:' + u.user.id;
    if (!key || key.length < 8 || key.length > 128) fail(400, 'invalid_request', 'Idempotency-Key required');
    const hash = JSON.stringify({ name, site_type: b.site_type }), prev = await store.getIdem(scope, key);
    if (prev) {
     if (prev.request_hash !== hash) fail(409, 'idempotency_conflict', 'idempotency key reused with a different body');
     return J(prev.response.status, prev.response.body);
    }
    const site = await store.createSite(u.user.id, name, b.site_type), body = { site: siteView(site) };
    await store.putIdem(scope, key, hash, { status: 201, body }, site.id);
    return J(201, body, { location: '/api/v1/sites/' + site.id });
   }
   const siteId = r[1];
   const svc=()=>releaseSvcs();
   if(r[2]==='releases'&&r.length===3&&m==='POST'){needCsrf(req,u);await needSite(ctx,siteId,['owner','editor']);const b=await readJson(req),release=await svc().rls.buildRelease({site_id:siteId,task_id:b.task_id,content:b.content});return J(201,{release},{location:'/api/v1/sites/'+siteId+'/releases/'+release.id});}
   if(r[2]==='releases'&&r.length===4&&m==='GET'){await needSite(ctx,siteId);return J(200,{release:await svc().rls.getRelease(siteId,r[3])});}
   if(r[2]==='releases'&&r.length===5&&r[4]==='approvals'&&m==='POST'){needCsrf(req,u);await needSite(ctx,siteId,['owner']);const b=await readJson(req),approval=await svc().pub.createApproval({userId:u.user.id,siteId,releaseId:r[3],ttlSeconds:b.ttl_seconds});return J(201,{approval},{location:'/api/v1/sites/'+siteId+'/approvals/'+approval.approval_id});}
   if(r[2]==='approvals'&&r.length===5&&r[4]==='publish'&&m==='POST'){needCsrf(req,u);await needSite(ctx,siteId,['owner']);return J(200,await svc().pub.publish({userId:u.user.id,siteId,approvalId:r[3]}));}
   if(r[2]==='live'&&r.length===3&&m==='GET'){await needSite(ctx,siteId);return J(200,{live:await svc().pub.getLive(siteId)});}
   if(r[2]==='rollback'&&r.length===3&&m==='POST'){needCsrf(req,u);await needSite(ctx,siteId,['owner']);const b=await readJson(req);return J(200,await svc().rbk.rollback({userId:u.user.id,siteId,releaseId:b.release_id,reason:b.reason,expectedLiveId:b.expected_live_id}));}
   if (r.length === 2 && m === 'GET') return J(200, { site: siteView(await needSite(u, siteId)) });
   if (r.length === 2 && m === 'PATCH') {
    needCsrf(req, u);
    await needSite(u, siteId, ['owner', 'editor']);
    const b = await readJson(req), patch = {}, fields = {};
    if ('name' in b) { const n = str(b.name); if (n.length < 1 || n.length > 80) fields.name = '1..80 characters'; else patch.name = n; }
    if ('status' in b) { if (!STATUSES.includes(b.status)) fields.status = 'invalid'; else patch.status = b.status; }
    bad(fields);
    return J(200, { site: siteView(await store.updateSite(siteId, patch)) });
   }
   if (r.length === 2 && m === 'DELETE') {
    needCsrf(req, u);
    await needSite(u, siteId, ['owner']);
    await store.softDeleteSite(siteId);
    return J(204);
   }
  }
  fail(404, 'not_found', 'route not found');
 }
 return {
  store,
  taskService: tasks,
  async fetch(req) {
   const requestId = crypto.randomUUID();
   try { return await handle(req, requestId); } catch (e) {
    if (e instanceof HttpError) return J(e.status, { error: { code: e.code, message: e.message, ...(e.extra || {}), request_id: requestId } });
    const st=e&&typeof e.status==='number'&&e.status>=400&&e.status<600&&typeof e.code==='string'?e.status:0;
    if(st)return J(st,{error:{code:st===500?'internal_error':e.code,message:st===500?'internal error':e.message,request_id:requestId}});
    return J(500, { error: { code: 'internal_error', message: 'internal error', request_id: requestId } });
   }
  },
 };
}
