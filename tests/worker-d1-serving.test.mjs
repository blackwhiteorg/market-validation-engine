import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createWorker } from '../website-builder/src/worker.mjs';
import { PREVIEW_URL_BASE } from '../website-builder/src/preview-access.mjs';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
const sqliteTest = { skip: !DatabaseSync && 'node:sqlite missing' };
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'website-builder');
const migration1 = readFileSync(join(root, 'migrations/0001_init_core_store.sql'), 'utf8');
const migration2 = readFileSync(join(root, 'migrations/0002_release_pipeline.sql'), 'utf8');
const HOST = 'sites.chabooksaz.ir';

function openDb() {
  const dir = mkdtempSync(join(tmpdir(), 'wb-worker-d1-'));
  const sqlite = new DatabaseSync(join(dir, 'db.sqlite'));
  sqlite.exec('PRAGMA foreign_keys = ON');
  sqlite.exec(migration1);
  sqlite.exec(migration2);
  const db = {
    sqlite,
    prepare(sql) {
      const stmt = sqlite.prepare(sql);
      let args = [];
      const bound = {
        bind: (...a) => { args = a; return bound; },
        async first() { const r = stmt.get(...args); return r ? { ...r } : null; },
        async all() { return { results: stmt.all(...args).map((r) => ({ ...r })) }; },
        async run() { const r = stmt.run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
        _exec: () => stmt.run(...args),
      };
      return bound;
    },
    async batch(list) { return list.map((s) => ({ success: true, meta: { changes: Number(s._exec().changes) } })); },
  };
  return { dir, sqlite, db };
}

test('worker composes D1 stores: preview tokens, /p preview and /s public routes work end to end', sqliteTest, async () => {
  const { dir, sqlite, db } = openDb();
  try {
    const clock = { t: Date.UTC(2026, 11, 17, 10, 0, 0) };
    const worker = createWorker({ allowedHosts: [HOST], now: () => new Date(clock.t), logger: () => {} });
    const env = { DB: db };
    const reqHost = (path, opts = {}) => {
      const headers = { host: opts.host || HOST };
      if (opts.cookie) headers.cookie = 'mve_session=' + opts.cookie;
      if (opts.csrf) headers['x-csrf-token'] = opts.csrf;
      if (opts.idem) headers['idempotency-key'] = opts.idem;
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      return new Request('https://' + HOST + path, { method: opts.method || 'GET', headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    };
    const call = async (path, opts = {}) => {
      const res = await worker.fetch(reqHost(path, opts), env);
      const text = await res.text();
      let body = text;
      try { body = text ? JSON.parse(text) : null; } catch {}
      return { res, status: res.status, headers: res.headers, body, text };
    };
    const api = (method, path, opts = {}) => call('/api/v1' + path, { ...opts, method });
    const signup = async (name) => {
      const r = await api('POST', '/auth/signup', { body: { email: name + '@example.test', password: 'passw0rd-123' } });
      assert.equal(r.status, 201, r.text);
      return { cookie: r.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: r.headers.get('x-csrf-token') };
    };
    const owner = await signup('d1-worker');
    const created = await api('POST', '/sites', { cookie: owner.cookie, csrf: owner.csrf, idem: 'd1-worker-site-0001', body: { name: 'کارگاه دی‌وان', site_type: 'corporate' } });
    assert.equal(created.status, 201, created.text);
    const site = created.body.site;
    const content = { pages: [{ slug: 'home', title: 'خانه دی‌وان' }, { slug: 'about', title: 'درباره دی‌وان' }] };
    const built = await api('POST', `/sites/${site.id}/releases`, { cookie: owner.cookie, csrf: owner.csrf, body: { task_id: 't-d1', content } });
    assert.equal(built.status, 201, built.text);
    const release = built.body.release;
    assert.equal(release.status, 'preview_ready');

    const issued = await api('POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: owner.cookie, csrf: owner.csrf, body: {} });
    assert.equal(issued.status, 201, issued.text);
    const preview = issued.body.preview;
    assert.equal(preview.noindex, true);
    assert.ok(preview.preview_url.startsWith(PREVIEW_URL_BASE));
    const raw = preview.preview_url.slice(PREVIEW_URL_BASE.length);
    assert.match(raw, /^[a-f0-9]{64}$/);
    const rows = sqlite.prepare('SELECT * FROM release_preview_tokens').all();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].token_hash, (await sha256(raw)));
    assert.notEqual(rows[0].token_hash, raw);
    assert.equal(rows[0].revoked_at, null);
    assert.deepEqual(JSON.parse(rows[0].scopes_json), ['read:release', 'read:assets']);
    assert.ok(!JSON.stringify(rows).includes(raw), 'raw token must never be stored');

    const page = await call('/p/' + raw);
    assert.equal(page.status, 200, page.text);
    assert.equal(page.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    assert.ok(page.headers.get('cache-control').includes('private'));
    assert.ok(page.headers.get('cache-control').includes('no-store'));
    assert.ok(page.text.includes('خانه دی‌وان'));
    const about = await call('/p/' + raw + '/about');
    assert.equal(about.status, 200);
    assert.ok(about.text.includes('درباره دی‌وان'));
    const missingPreview = await call('/p/' + raw + '/nope');
    assert.equal(missingPreview.status, 404);
    assert.equal(missingPreview.headers.get('x-robots-tag'), 'noindex, nofollow, noarchive');
    const invalid = await call('/p/' + '0'.repeat(64));
    assert.equal(invalid.status, 404);
    assert.ok(invalid.headers.get('cache-control').includes('no-store'));
    assert.equal((await call('/p/not-a-token')).status, 404);

    // Cross-site release id cannot be issued through another site.
    const other = await signup('d1-other');
    const otherSite = (await api('POST', '/sites', { cookie: other.cookie, csrf: other.csrf, idem: 'd1-other-site-0001', body: { name: 'دیگر', site_type: 'corporate' } })).body.site;
    const cross = await api('POST', `/sites/${otherSite.id}/previews/${release.id}/token`, { cookie: other.cookie, csrf: other.csrf, body: {} });
    assert.equal(cross.status, 404);

    // Expired token fails closed.
    clock.t += 49 * 3600 * 1000;
    const expired = await call('/p/' + raw);
    assert.equal(expired.status, 404);
    assert.ok(expired.headers.get('cache-control').includes('no-store'));
    clock.t = Date.UTC(2026, 11, 17, 10, 0, 0);

    // Revoked token fails closed.
    const issued2 = await api('POST', `/sites/${site.id}/previews/${release.id}/token`, { cookie: owner.cookie, csrf: owner.csrf, body: { ttl_seconds: 600 } });
    assert.equal(issued2.status, 201, issued2.text);
    const raw2 = issued2.body.preview.preview_url.slice(PREVIEW_URL_BASE.length);
    assert.equal((await call('/p/' + raw2)).status, 200);
    sqlite.prepare('UPDATE release_preview_tokens SET revoked_at = ? WHERE token_hash = ?').run('2026-12-17T10:05:00.000Z', await sha256(raw2));
    assert.equal((await call('/p/' + raw2)).status, 404);

    // Release in an invalid status cannot issue a preview token (409, no leak).
    const badRel = await api('POST', `/sites/${site.id}/releases`, { cookie: owner.cookie, csrf: owner.csrf, body: { task_id: 't-bad', content } });
    assert.equal(badRel.status, 201);
    sqlite.prepare("UPDATE site_releases SET status = 'archived' WHERE id = ?").run(badRel.body.release.id);
    const notReady = await api('POST', `/sites/${site.id}/previews/${badRel.body.release.id}/token`, { cookie: owner.cookie, csrf: owner.csrf, body: {} });
    assert.equal(notReady.status, 409);
    assert.equal(notReady.body.error.code, 'preview_not_ready');

    // Public route: draft site and unpublished release are 404.
    const slug = site.public_slug;
    assert.equal((await call('/s/' + slug)).status, 404);
    assert.equal((await api('PATCH', `/sites/${site.id}`, { cookie: owner.cookie, csrf: owner.csrf, body: { status: 'active' } })).status, 200);
    assert.equal((await call('/s/' + slug)).status, 404);

    const approval = await api('POST', `/sites/${site.id}/releases/${release.id}/approvals`, { cookie: owner.cookie, csrf: owner.csrf, body: {} });
    assert.equal(approval.status, 201, approval.text);
    const published = await api('POST', `/sites/${site.id}/approvals/${approval.body.approval.approval_id}/publish`, { cookie: owner.cookie, csrf: owner.csrf, body: {} });
    assert.equal(published.status, 200, published.text);
    const pub = await call('/s/' + slug);
    assert.equal(pub.status, 200, pub.text);
    assert.ok(pub.text.includes('خانه دی‌وان'));
    assert.ok(pub.headers.get('cache-control').startsWith('public'));
    assert.ok(pub.text.includes('robots') && pub.text.includes('index,follow'));
    const pubAbout = await call('/s/' + slug + '/about');
    assert.equal(pubAbout.status, 200);
    assert.ok(pubAbout.text.includes('درباره دی‌وان'));
    const pubMissing = await call('/s/' + slug + '/missing');
    const pubUnknown = await call('/s/unknownslug123');
    assert.equal(pubMissing.status, 404);
    assert.equal(pubUnknown.status, 404);
    assert.equal(pubMissing.text, pubUnknown.text);
    assert.equal((await call('/s/' + slug, { method: 'POST' })).status, 405);

    // Published release on a still-draft site stays private (404).
    const draftSite = otherSite;
    const draftRel = await api('POST', `/sites/${draftSite.id}/releases`, { cookie: other.cookie, csrf: other.csrf, body: { task_id: 't-draft', content } });
    assert.equal(draftRel.status, 201, draftRel.text);
    const draftApproval = await api('POST', `/sites/${draftSite.id}/releases/${draftRel.body.release.id}/approvals`, { cookie: other.cookie, csrf: other.csrf, body: {} });
    assert.equal(draftApproval.status, 201, draftApproval.text);
    const draftPublished = await api('POST', `/sites/${draftSite.id}/approvals/${draftApproval.body.approval.approval_id}/publish`, { cookie: other.cookie, csrf: other.csrf, body: {} });
    assert.equal(draftPublished.status, 200, draftPublished.text);
    assert.equal((await call('/s/' + draftSite.public_slug)).status, 404);

    // Hybrid preview store exposes token methods directly.
    const { createD1HybridStore } = await import('../website-builder/src/d1-hybrid-store.mjs');
    const hybrid = createD1HybridStore({ db, now: () => new Date(clock.t) });
    for (const name of ['saveToken', 'tokenByHash', 'revokeToken', 'revokeRelease', 'releases', 'findPublicSite', 'findPublishedPage', 'findPreviewPage', 'assets']) {
      assert.equal(typeof hybrid[name], 'function', name);
    }
    assert.equal(await hybrid.findPublicSite(slug).then((s) => s.site_id), site.id);
    assert.equal((await hybrid.findPublishedPage(site.id, release.id, 'home')).status, 'published');
    assert.equal(await hybrid.findPublishedPage(site.id, release.id, 'missing'), null);
    assert.equal((await hybrid.findPreviewPage(site.id, badRel.body.release.id, 'home')), null);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

async function sha256(value) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
}
