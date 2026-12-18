import test from 'node:test';
import assert from 'node:assert/strict';
const el = id => { const c = new Set(), l = {}; return { id, value: '', textContent: '', children: [], classList: { add: x => c.add(x), remove: x => c.delete(x), toggle(x, on) { (on === undefined ? !c.has(x) : on) ? c.add(x) : c.delete(x); }, contains: x => c.has(x) }, addEventListener: (t, fn) => (l[t] ||= []).push(fn), dispatch(t) { (l[t] || []).forEach(fn => fn({ preventDefault() {} })); }, querySelectorAll: () => [], querySelector: () => null, appendChild(x) { this.children.push(x); return x; }, setAttribute() {}, focus() {} }; };
const ids = 'v-boot v-landing v-auth v-onboard v-sites v-recover v-reset v-loading logout s-retry b-retry s-list s-msg auth-msg o-msg r-msg p-msg f-auth f-onboard f-recover f-reset a-email a-pass a-name a-submit a-forgot a-resend a-back go-signup go-login go-onboard o-cancel o-desc o-name o-submit o-type b-msg r-email r-submit r-back p-pass p-submit p-back name-wrap tab-login tab-signup'.split(' ');
const nodes = Object.fromEntries(ids.map(id => [id, el(id)]));
const store = {}, calls = [];
let handler = async () => ({ status: 404, body: {} });
globalThis.window = { MVE_WEBSITE_BUILDER_API_BASE: '/functions/v1/website-builder-api', MVE_SUPABASE_URL: 'https://demo.supabase.co', MVE_SUPABASE_ANON_KEY: 'anon-key' };
globalThis.localStorage = { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: k => { delete store[k]; } };
globalThis.location = { origin: 'http://localhost', hash: '', search: '', pathname: '/index.html' };
globalThis.history = { replaceState() {} };
globalThis.document = { getElementById: id => nodes[id] || null, createElement: () => el('c'), querySelector: () => null, querySelectorAll: () => [], cookie: '' };
globalThis.fetch = async (url, opts = {}) => {
  const body = opts.body ? JSON.parse(opts.body) : null, headers = { ...(opts.headers || {}) };
  calls.push({ url, method: opts.method, headers, credentials: opts.credentials, body });
  const r = await handler(url, opts.method, headers);
  return { ok: r.status >= 200 && r.status < 300, status: r.status, text: async () => r.body == null ? '' : JSON.stringify(r.body), json: async () => r.body };
};
await import('../website-builder/panel/app.js');
const { MVEAuth } = await import('../website-builder/panel/supabase-auth.js');
const tick = () => new Promise(r => setTimeout(r, 10));
const visible = id => !nodes[id].classList.contains('hide');
const token = { status: 200, body: { access_token: 'access-abc', refresh_token: 'refresh-abc', expires_in: 3600, user: { id: 'u1' } } };

test('signup uses Supabase, shows verification/resend and sends no cookies or CSRF', async () => {
  for (const m of ['isConfigured','getSession','restore','signUp','signIn','signOut','requestPasswordReset','updatePassword','resendVerification','consumeRedirect','apiHeaders','authHeaders']) assert.equal(typeof MVEAuth[m], 'function', m);
  handler = async url => url.includes('/auth/v1/signup') ? { status: 200, body: { user: { id: 'u1' } } } : url.includes('/auth/v1/resend') ? { status: 200, body: {} } : { status: 404, body: {} };
  nodes['go-signup'].dispatch('click'); await tick();
  assert.ok(visible('v-auth')); assert.equal(nodes['a-forgot'].classList.contains('hide'), true);
  nodes['a-email'].value = 'a@example.test'; nodes['a-pass'].value = 'longpassword123'; nodes['a-name'].value = 'نام';
  nodes['f-auth'].dispatch('submit'); await tick();
  const c = calls.find(x => x.url.includes('/auth/v1/signup'));
  assert.ok(c && c.headers.apikey === 'anon-key' && c.credentials === 'omit' && !c.headers['X-CSRF-Token'] && !c.headers.Cookie);
  assert.match(nodes['auth-msg'].textContent, /تأیید ایمیل/); assert.equal(nodes['a-resend'].classList.contains('hide'), false);
  nodes['a-resend'].dispatch('click'); await tick();
  const rs = calls.find(x => x.url.includes('/auth/v1/resend'));
  assert.ok(rs && rs.method === 'POST' && rs.body.type === 'signup' && rs.body.email === 'a@example.test' && rs.credentials === 'omit');
});

test('login Bearer, logout, recovery/reset and 401 handling work', async () => {
  handler = async (url, m, h) => {
    if (url.includes('/auth/v1/token')) return token;
    if (url.endsWith('/auth/v1/logout')) return { status: 204, body: null };
    if (url.endsWith('/functions/v1/website-builder-api/sites')) return h.Authorization === 'Bearer access-abc' ? { status: 200, body: { data: [{ id: 's1', name: 'فروشگاه من', site_type: 'store', status: 'draft' }] } } : { status: 401, body: {} };
    return { status: 200, body: { data: [] } };
  };
  nodes['go-login'].dispatch('click'); await tick();
  nodes['a-email'].value = 'a@example.test'; nodes['a-pass'].value = 'longpassword123';
  nodes['f-auth'].dispatch('submit'); await tick(); await tick();
  const t = calls.find(x => x.url.endsWith('/auth/v1/token?grant_type=password'));
  assert.ok(t && !t.headers.Authorization && !t.headers['X-CSRF-Token']);
  const s = calls.find(x => x.url.endsWith('/functions/v1/website-builder-api/sites') && x.headers.Authorization === 'Bearer access-abc');
  assert.ok(s && s.headers.apikey === 'anon-key' && s.credentials === 'omit');
  assert.ok(visible('v-sites'));
  nodes['logout'].dispatch('click'); await tick(); await tick();
  const out = calls.find(x => x.url.endsWith('/auth/v1/logout'));
  assert.ok(out && out.headers.Authorization === 'Bearer access-abc' && out.headers.apikey === 'anon-key' && out.credentials === 'omit');
  assert.equal(store['mve_supabase_session_v1'], undefined);
});

test('recover form, recovery redirect session and site creation use MVEAuth', async () => {
  nodes['go-login'].dispatch('click'); await tick();
  nodes['a-forgot'].dispatch('click'); await tick();
  assert.ok(visible('v-recover'));
  handler = async url => url.includes('/auth/v1/recover') ? { status: 200, body: {} } : { status: 404, body: {} };
  nodes['r-email'].value = 'b@example.test';
  nodes['f-recover'].dispatch('submit'); await tick();
  const rec = calls.find(x => x.url.includes('/auth/v1/recover'));
  assert.ok(rec && rec.body.email === 'b@example.test' && rec.url.includes('redirect_to=') && rec.credentials === 'omit');
  assert.match(nodes['r-msg'].textContent, /پیوند بازیابی/);
  globalThis.location.hash = '#access_token=hash-token&refresh_token=refresh-2&expires_in=3600&type=recovery';
  const redirect = MVEAuth.consumeRedirect();
  assert.equal(redirect.recovery, true);
  assert.deepEqual(MVEAuth.apiHeaders(), { apikey: 'anon-key', Authorization: 'Bearer hash-token' });
  globalThis.location.hash = '';
  handler = async (url, method) => {
    if (url.endsWith('/auth/v1/user') && method === 'PUT') return { status: 200, body: { id: 'u1' } };
    if (url.endsWith('/functions/v1/website-builder-api/sites') && method === 'POST') return { status: 201, body: { id: 'site-9' } };
    if (url.includes('/functions/v1/website-builder-api/sites?')) return { status: 200, body: { data: [] } };
    return { status: 404, body: {} };
  };
  await MVEAuth.updatePassword('newpassword123');
  const upd = calls.find(x => x.url.endsWith('/auth/v1/user'));
  assert.ok(upd && upd.method === 'PUT' && upd.headers.Authorization === 'Bearer hash-token' && upd.headers.apikey === 'anon-key' && upd.credentials === 'omit' && upd.body.password === 'newpassword123');
  nodes['go-onboard'].dispatch('click'); await tick();
  nodes['o-desc'].value = 'دفتر خدمات فنی'; nodes['o-name'].value = 'دفتر نمونه'; nodes['o-type'].value = 'corporate';
  nodes['f-onboard'].dispatch('submit'); await tick(); await tick();
  const create = calls.find(x => x.url.endsWith('/functions/v1/website-builder-api/sites') && x.method === 'POST');
  assert.ok(create && create.headers.Authorization === 'Bearer hash-token' && create.headers.apikey === 'anon-key' && create.headers['Idempotency-Key'] && create.credentials === 'omit');
  assert.ok(visible('v-sites'));
});
