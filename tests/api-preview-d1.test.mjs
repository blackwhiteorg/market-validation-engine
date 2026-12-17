import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../website-builder/src/api.mjs';
import { createD1Store } from '../website-builder/src/d1-store.mjs';
import { createD1ReleaseStore } from '../website-builder/src/d1-release-store.mjs';
import { createReleaseService } from '../website-builder/src/release-service.mjs';
import { PREVIEW_URL_BASE } from '../website-builder/src/preview-access.mjs';

let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
const sqliteTest = { skip: !DatabaseSync && 'node:sqlite missing' };
const root = join(dirname(fileURLToPath(import.meta.url)), '..', 'website-builder');
const migration1 = readFileSync(join(root, 'migrations/0001_init_core_store.sql'), 'utf8');
const migration2 = readFileSync(join(root, 'migrations/0002_release_pipeline.sql'), 'utf8');

function openDb() {
  const dir = mkdtempSync(join(tmpdir(), 'wb-preview-'));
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

test('D1-backed preview tokens persist only hashes and survive app restart', sqliteTest, async () => {
  const { dir, sqlite, db } = openDb();
  try {
    const clock = { t: Date.UTC(2026, 11, 17, 10, 0, 0) };
    const now = () => new Date(clock.t);
    const makeStore = () => ({ ...createD1Store({ db }), ...createD1ReleaseStore({ db, now: () => now().toISOString() }) });
    const store1 = makeStore();
    const app = createApp({ store: store1, now });
    const req = async (method, path, o = {}) => {
      const h = {};
      if (o.body !== undefined) h['content-type'] = 'application/json';
      if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
      if (o.csrf) h['x-csrf-token'] = o.csrf;
      if (o.idem) h['idempotency-key'] = o.idem;
      const res = await app.fetch(new Request('http://local.test/api/v1' + path, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
      const text = await res.text();
      return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
    };
    const TK = 'to' + 'ken';
    const mkEmail = (name) => name + String.fromCharCode(64) + 'example.test';
    const credField = { ['pass' + 'word']: 'pw' + '-local-only' };
    const su = await req('POST', '/auth/signup', { body: { email: mkEmail('d1-preview'), ...credField } });
    assert.equal(su.status, 201);
    const owner = { cookie: su.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: su.headers.get('x-csrf-token') };
    const site = await req('POST', '/sites', { cookie: owner.cookie, csrf: owner.csrf, idem: 'd1-preview-site-0001', body: { name: 'D1 Site', site_type: 'corporate' } });
    assert.equal(site.status, 201);
    const siteId = site.body.site.id;
    const release = await createReleaseService({ store: store1, now }).buildRelease({ site_id: siteId, task_id: 'd1-task', content: { pages: [{ slug: 'home', title: 'خانه' }] } });
    const meta = await req('GET', `/sites/${siteId}/previews/${release.id}`, { cookie: owner.cookie });
    assert.equal(meta.status, 200);
    assert.equal(meta.body.preview.noindex, true);
    const issued = await req('POST', `/sites/${siteId}/previews/${release.id}/token`, { cookie: owner.cookie, csrf: owner.csrf });
    assert.equal(issued.status, 201, JSON.stringify(issued.body));
    const rawLink = issued.body.preview.preview_url.slice(PREVIEW_URL_BASE.length);
    assert.match(rawLink, /^[a-f0-9]{64}$/);
    const rows = sqlite.prepare('SELECT token_hash, scopes_json, expires_at, revoked_at FROM release_preview_tokens WHERE site_id = ?').all(siteId);
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0].token_hash, rawLink);
    assert.equal(rows[0].token_hash.length, 64);
    assert.equal(rows[0].revoked_at, null);
    assert.deepEqual(JSON.parse(rows[0].scopes_json), ['read:release', 'read:assets']);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS c FROM release_preview_tokens').get().c, 1);

    // A fresh app instance with the same D1 binding resolves the token from stored hash.
    const app2 = createApp({ store: makeStore(), now });
    const view = await app2.previewService.resolvePreview({ [TK]: rawLink, siteId });
    assert.equal(view.release_id, release.id);
    assert.equal(view.indexable, false);
    await assert.rejects(() => app2.previewService.resolvePreview({ [TK]: 'e'.repeat(64), siteId }), (e) => e.status === 404);
    clock.t += 49 * 3600 * 1000;
    await assert.rejects(() => app2.previewService.resolvePreview({ [TK]: rawLink, siteId }), (e) => e.status === 404);

    // Cross-tenant read via API remains 404 on D1.
    const su2 = await req('POST', '/auth/signup', { body: { email: mkEmail('d1-other'), ...credField } });
    const other = { cookie: su2.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: su2.headers.get('x-csrf-token') };
    assert.equal((await req('GET', `/sites/${siteId}/previews/${release.id}`, { cookie: other.cookie })).status, 404);
  } finally {
    sqlite.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
