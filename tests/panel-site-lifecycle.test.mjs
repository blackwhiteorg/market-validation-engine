// Offline site lifecycle tests (#826). No network or real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorkspaceApi, createWorkspaceController, parseSitePatch } from '../website-builder/panel/site-workspace.js';
import { buildDelivery } from '../website-builder/panel/site-delivery.js';

const read = (p) => readFileSync(new URL('../website-builder/panel/' + p, import.meta.url), 'utf8');
const J = (b, s = 200) => ({ ok: s < 300, status: s, json: async () => b });
const AUTH = { apiHeaders: () => ({ apikey: 'anon-test', Authorization: 'Bearer test-session' }) };
const one = (fetchImpl) => createWorkspaceApi({ baseUrl: '/b', auth: AUTH, fetchImpl });
const SITE = { id: 'site-1', name: 'دفتر نمونه', site_type: 'corporate', status: 'draft', public_slug: 'my-shop' };
const FA = /[\u0600-\u06FF]/;
const BAD = [{}, { name: '' }, { name: ' ' }, { name: 'x'.repeat(81) }, { name: 'a\nb' }, { status: 'deleted' }, { status: 1 }, { name: 'ok', owner_id: 'x' }, { id: 'x' }, { public_slug: 'x' }];

test('parseSitePatch validation before fetch', async () => {
  assert.deepEqual(parseSitePatch({ name: '  نام تازه  ' }), { name: 'نام تازه' });
  assert.deepEqual(parseSitePatch({ status: 'active' }), { status: 'active' });
  for (const b of BAD) assert.throws(() => parseSitePatch(b), (e) => FA.test(e.message));
  const api = one(async () => { throw new Error('must not fetch'); });
  await assert.rejects(() => api.updateSite('site-1', { name: '' }), (e) => FA.test(e.message));
});

test('updateSite PATCH contract', async () => {
  const calls = [];
  const api = one(async (u, i) => { calls.push({ u, i }); return J({ ok: true, site: { ...SITE, name: 'نام تازه', status: 'active', owner_id: 'hidden' } }); });
  const s = await api.updateSite('site-1', { name: ' نام تازه ', status: 'active' });
  assert.equal(calls[0].u, '/b/sites/site-1');
  assert.equal(calls[0].i.method, 'PATCH');
  assert.equal(calls[0].i.headers.Authorization, 'Bearer test-session');
  assert.deepEqual(JSON.parse(calls[0].i.body), { name: 'نام تازه', status: 'active' });
  assert.equal(s.name, 'نام تازه');
  assert.equal(s.owner_id, undefined);
});

test('updateSite Persian errors', async () => {
  for (const [st, code] of [[401, 'unauthenticated'], [403, 'forbidden'], [404, 'not_found'], [422, 'validation_failed'], [409, 'conflict']]) {
    await assert.rejects(() => one(async () => J({ ok: false }, st)).updateSite('site-1', { status: 'active' }), (e) => e.code === code && e.status === st && FA.test(e.message));
  }
  await assert.rejects(() => one(async () => { throw new Error('offline'); }).updateSite('site-1', { status: 'active' }), (e) => e.code === 'network_error' && FA.test(e.message));
  await assert.rejects(() => one(async () => J({ site: { id: 'x', name: 'n', site_type: 'shop', status: 'active' } })).updateSite('site-1', { status: 'active' }), (e) => e.code === 'invalid_response');
});

const mock = (extra = {}) => {
  const calls = [];
  const fetchImpl = async (u, i) => {
    calls.push({ u, i });
    if (i.method === 'PATCH') return extra.patch ? extra.patch() : J({ ok: true, site: { ...SITE, ...JSON.parse(i.body) } });
    if (u.endsWith('/sites/site-1')) return J({ site: { ...SITE, ...(extra.role ? { role: extra.role } : {}) } });
    if (u.endsWith('/settings')) return J({ settings: { settings_json: {}, version: 1 } });
    if (u.endsWith('/pages') || u.endsWith('/tasks')) return J({ data: [] });
    return J({}, 404);
  };
  return { calls, api: one(fetchImpl) };
};

test('viewer and 401 gating', async () => {
  const m = mock({ role: 'viewer' }), c = createWorkspaceController({ api: m.api });
  assert.equal((await c.load('site-1')).canEdit, false);
  assert.equal(await c.renameSite('نام جدید'), null);
  assert.equal(await c.changeStatus('active', { confirm: () => true }), null);
  assert.equal(m.calls.some((x) => x.i.method === 'PATCH'), false);
  assert.ok(FA.test(c.getState().updateError.message));
  const u = one(async () => J({}, 401));
  const us = await createWorkspaceController({ api: u }).load('site-1');
  assert.equal(us.error.code, 'unauthenticated');
  assert.ok(FA.test(us.error.message));
});

test('confirm, rename, activate, delivery and failure state', async () => {
  const m = mock();
  let answer = false;
  const c = createWorkspaceController({ api: m.api, confirm: () => answer });
  await c.load('site-1');
  assert.equal(await c.changeStatus('active'), null);
  assert.equal(m.calls.some((x) => x.i.method === 'PATCH'), false);
  answer = true;
  assert.equal((await c.changeStatus('active')).status, 'active');
  const s1 = c.getState();
  assert.deepEqual(JSON.parse(m.calls.find((x) => x.i.method === 'PATCH').i.body), { status: 'active' });
  const d = buildDelivery({ site: s1.site, tasks: s1.tasks });
  assert.equal(d.phase, 'published');
  assert.match(d.url, /\/sites\/my-shop\/$/);
  assert.equal((await c.renameSite(' نام تازه ')).name, 'نام تازه');
  assert.deepEqual(JSON.parse(m.calls.filter((x) => x.i.method === 'PATCH').at(-1).i.body), { name: 'نام تازه' });
  const fc = createWorkspaceController({ api: mock({ patch: async () => J({ ok: false }, 409) }).api, confirm: () => true });
  await fc.load('site-1');
  assert.equal(await fc.changeStatus('archived'), null);
  assert.equal(fc.getState().site.status, 'draft');
  assert.equal(fc.getState().updateError.code, 'conflict');
  assert.ok(FA.test(fc.getState().updateError.message));
});

test('page controls wiring', () => {
  const html = read('site-workspace.html'), js = read('site-workspace.js');
  for (const re of [/id="manage-section"/, /<label for="site-name">نام سایت<\/label>/, /id="save-name"/, /id="activate-site"/, /id="archive-site"/, /s\.canEdit/, /updateError/, /window\.confirm/, /renameSite\(/, /changeStatus\(/]) assert.match(html, re);
  assert.match(js, /async updateSite\(id, patch\)/);
  assert.doesNotMatch(html, /localStorage|\b(GitHub|Agent|Issue|Supabase|PR)\b/i);
  assert.doesNotMatch(js, /localStorage|service_role|SUPABASE_|secret/i);
});
