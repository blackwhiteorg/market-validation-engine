// Offline tests for panel site delivery (#683). No network or real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildDelivery } from '../website-builder/panel/site-delivery.js';
import { createWorkspaceApi, createWorkspaceController } from '../website-builder/panel/site-workspace.js';

const read = (p) => readFileSync(new URL('../website-builder/panel/' + p, import.meta.url), 'utf8');
const J = (b, s = 200) => ({ ok: s < 300, status: s, json: async () => b });
const site = { id: 'site-1', name: 'دفتر نمونه', site_type: 'corporate', status: 'draft', updated_at: '2026-12-17T10:00:00Z' };
const TECH = /\b(GitHub|Supabase|Issue|PR|Agent|Bot|token|draft|catalog|shop|failed|blocked|partial|ready-for-preview)\b/i;

function assertPersianText(d) {
  for (const text of [d.label, ...(d.message ? [d.message] : []), ...(d.guide || [])]) {
    assert.match(text, /[\u0600-\u06FF]/, `Persian text expected: ${text}`);
    assert.doesNotMatch(text, TECH, `technical word in visible text: ${text}`);
  }
}

test('delivery states map to Persian labels and safe public URL', () => {
  const blank = buildDelivery({ site, tasks: [] });
  assert.equal(blank.phase, 'building');
  assert.equal(blank.label, 'در حال ساخت');
  assert.equal(blank.url, null);
  assert.equal(blank.updated_at, site.updated_at);
  assertPersianText(blank);

  const working = buildDelivery({ site, tasks: [{ id: 't1', status: 'in_progress', created_at: '2026-12-17T10:00:00Z' }] });
  assert.equal(working.phase, 'building');
  const preview = buildDelivery({ site, tasks: [
    { id: 't0', status: 'done', created_at: '2026-12-17T09:00:00Z' },
    { id: 't1', status: 'ready-for-preview', created_at: '2026-12-17T11:00:00Z' }
  ] });
  assert.equal(preview.phase, 'preview');
  assert.equal(preview.label, 'آماده پیش‌نمایش');
  assert.equal(preview.url, null);
  assertPersianText(preview);

  const failed = buildDelivery({ site, tasks: [{ id: 't2', status: 'failed', created_at: '2026-12-17T11:00:00Z' }] });
  assert.equal(failed.phase, 'error');
  assert.equal(failed.label, 'خطا');
  assert.equal(failed.url, null);
  assert.match(failed.message, /خطا/);
  assertPersianText(failed);

  const published = buildDelivery({ site: { ...site, status: 'active', public_slug: 'my-shop' }, tasks: [] });
  assert.equal(published.phase, 'published');
  assert.equal(published.label, 'منتشر شد');
  assert.equal(published.url, 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/');
  assert.match(published.guide.join(' '), /کپی لینک/);
  assertPersianText(published);

  for (const slug of ['', null, '../other', 'Bad Slug', 'a/b']) {
    const bad = buildDelivery({ site: { ...site, status: 'active', public_slug: slug }, tasks: [] });
    assert.equal(bad.phase, 'error');
    assert.equal(bad.url, null);
    assertPersianText(bad);
  }
  const archived = buildDelivery({ site: { ...site, status: 'archived' }, tasks: [] });
  assert.equal(archived.phase, 'archived');
  assert.equal(archived.url, null);
  assertPersianText(archived);
});

test('delivery only loads own site from API and hides data on 403/404', async () => {
  for (const [status, code, text] of [[403, 'forbidden', 'دسترسی ندارید.'], [404, 'not_found', 'این سایت پیدا نشد.']]) {
    const urls = [];
    const api = createWorkspaceApi({ baseUrl: '/functions/v1/website-builder-api', fetchImpl: async (u) => { urls.push(u); return J({}, status); } });
    const c = createWorkspaceController({ api });
    const st = await c.load('site-1');
    assert.equal(st.phase, 'error');
    assert.equal(st.error.code, code);
    assert.equal(st.error.message, text);
    assert.equal(st.site, null);
    assert.equal(buildDelivery({ site: st.site, tasks: st.tasks }).url, null);
    assert.deepEqual(urls, ['/functions/v1/website-builder-api/sites/site-1']);
    assert.doesNotMatch(urls.join(' '), /user_id|other-site/);
  }

  const api = createWorkspaceApi({ baseUrl: '/functions/v1/website-builder-api', fetchImpl: async (u) => {
    if (u === '/functions/v1/website-builder-api/sites/site-1') return J({ site: { ...site, status: 'active', public_slug: 'my-shop' } });
    if (u.endsWith('/tasks')) return J({ data: [{ id: 't1', status: 'published', created_at: '2026-12-17T11:00:00Z' }] });
    return J({}, 404);
  } });
  const st = await createWorkspaceController({ api }).load('site-1');
  assert.equal(st.phase, 'ready');
  assert.equal(st.site.public_slug, 'my-shop');
  assert.equal(st.tasks.length, 1);
  assert.equal(st.sections.tasks.state, 'ready');
  const d = buildDelivery({ site: st.site, tasks: st.tasks });
  assert.equal(d.phase, 'published');
  assert.equal(d.url, 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/');
});

test('workspace page exposes delivery UI without technical words or local storage', () => {
  const html = read('site-workspace.html');
  const js = read('site-delivery.js');
  assert.match(html, /dir="rtl"/);
  assert.match(html, /site-delivery\.js/);
  assert.match(html, /buildDelivery/);
  assert.match(html, /id="delivery-section"/);
  assert.match(html, /id="copy-link"/);
  assert.match(html, /باز کردن سایت/);
  assert.match(html, /کپی لینک/);
  assert.match(html, /تحویل سایت/);
  assert.doesNotMatch(html, /localStorage|\b(GitHub|Agent|Issue|Supabase|PR)\b/i);
  assert.doesNotMatch(js, /localStorage|service_role|SUPABASE_|secret/i);
  for (const label of ['در حال ساخت', 'آماده پیش‌نمایش', 'منتشر شد', 'خطا']) assert.match(js, new RegExp(label));
});
