import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
let DatabaseSync;
try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }
const needsSqlite = { skip: DatabaseSync ? false : 'node:sqlite is not available in this Node runtime' };
import { createD1Store } from '../src/d1-store.mjs';
import { createApp } from '../src/api.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATION = readFileSync(join(root, 'migrations/0001_init_core_store.sql'), 'utf8');

// Minimal D1-compatible facade over local SQLite (node:sqlite) for deterministic tests.
function openD1(path) {
 const sqlite = new DatabaseSync(path);
 sqlite.exec('PRAGMA foreign_keys = ON');
 const wrap = (sql) => {
  const stmt = sqlite.prepare(sql);
  let args = [];
  const api = {
   bind(...a) { args = a; return api; },
   async first() { const r = stmt.get(...args); return r ? { ...r } : null; },
   async all() { return { results: stmt.all(...args).map((r) => ({ ...r })) }; },
   async run() { const r = stmt.run(...args); return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } }; },
   _exec() { return stmt.run(...args); },
  };
  return api;
 };
 return {
  sqlite,
  prepare: (sql) => wrap(sql),
  async batch(statements) {
   const out = [];
   sqlite.exec('BEGIN');
   try {
    for (const s of statements) { const r = s._exec(); out.push({ success: true, meta: { changes: Number(r.changes) } }); }
    sqlite.exec('COMMIT');
    return out;
   } catch (e) {
    sqlite.exec('ROLLBACK');
    throw e;
   }
  },
  close() { sqlite.close(); },
 };
}

function tmpDb(t) {
 const dir = mkdtempSync(join(tmpdir(), 'wb-d1-'));
 t.after(() => rmSync(dir, { recursive: true, force: true }));
 return join(dir, 'builder.sqlite');
}

const call = async (app, method, path, o = {}) => {
 const h = {};
 if (o.body !== undefined) h['content-type'] = 'application/json';
 if (o.cookie) h.cookie = 'mve_session=' + o.cookie;
 if (o.csrf) h['x-csrf-token'] = o.csrf;
 if (o.idem) h['idempotency-key'] = o.idem;
 const res = await app.fetch(new Request('http://local.test/api/v1' + path, { method, headers: h, body: o.body === undefined ? undefined : JSON.stringify(o.body) }));
 const text = await res.text();
 return { status: res.status, headers: res.headers, body: text ? JSON.parse(text) : null };
};

test('migration is independent, idempotent and enforces site_id/FK boundaries', needsSqlite, async (t) => {
 const path = tmpDb(t);
 const db = openD1(path);
 db.sqlite.exec(MIGRATION);
 db.sqlite.exec(MIGRATION); // re-apply is safe
 const tables = db.sqlite.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
 for (const name of ['users', 'sessions', 'sites', 'site_members', 'site_settings', 'site_pages', 'idempotency_keys', 'website_builder_schema_migrations']) {
  assert.ok(tables.includes(name), 'missing table ' + name);
 }
 for (const name of tables) assert.ok(!name.startsWith('agent_') && !name.startsWith('revenue_') && name !== 'claims', 'gateway table must not exist: ' + name);
 const ver = db.sqlite.prepare('SELECT version, name FROM website_builder_schema_migrations').all();
 assert.deepEqual(ver.map((r) => [r.version, r.name]), [[1, '0001_init_core_store']]);
 for (const tbl of ['site_members', 'site_settings', 'site_pages']) {
  const col = db.sqlite.prepare(`PRAGMA table_info(${tbl})`).all().find((c) => c.name === 'site_id');
  assert.ok(col && col.notnull === 1, tbl + '.site_id must be NOT NULL');
 }
 // FK blocks a dependent record with a non-existent site_id.
 assert.throws(() => db.sqlite.prepare("INSERT INTO site_pages (id, site_id, slug, title, created_at, updated_at) VALUES ('p1', 'no-such-site', 'home', 'x', 't', 't')").run());
 db.close();
});

test('data survives restart: users, sessions, sites, members, pages, settings, idempotency', needsSqlite, async (t) => {
 const path = tmpDb(t);
 const db1 = openD1(path);
 db1.sqlite.exec(MIGRATION);
 const app1 = createApp({ store: createD1Store({ db: db1 }) });
 const s1 = await call(app1, 'POST', '/auth/signup', { body: { email: 'owner@example.test', password: 'passw0rd-123' } });
 assert.equal(s1.status, 201);
 const cookie = s1.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1];
 const csrf = s1.headers.get('x-csrf-token');
 const created = await call(app1, 'POST', '/sites', { cookie, csrf, idem: 'idem-restart-0001', body: { name: 'Restart Site', site_type: 'corporate' } });
 assert.equal(created.status, 201, JSON.stringify(created.body));
 const site = created.body.site;
 db1.close(); // simulate process/runtime restart

 const db2 = openD1(path);
 db2.sqlite.exec(MIGRATION);
 const app2 = createApp({ store: createD1Store({ db: db2 }) });
 const session = await call(app2, 'GET', '/auth/session', { cookie });
 assert.equal(session.body.authenticated, true);
 assert.equal(session.body.user.email, 'owner@example.test');
 const list = await call(app2, 'GET', '/sites', { cookie });
 assert.deepEqual(list.body.data.map((s) => s.id), [site.id]);
 const got = await call(app2, 'GET', '/sites/' + site.id, { cookie });
 assert.equal(got.status, 200);
 assert.equal(got.body.site.name, 'Restart Site');
 const replay = await call(app2, 'POST', '/sites', { cookie, csrf, idem: 'idem-restart-0001', body: { name: 'Restart Site', site_type: 'corporate' } });
 assert.equal(replay.status, 201);
 assert.equal(replay.body.site.id, site.id);
 const conflict = await call(app2, 'POST', '/sites', { cookie, csrf, idem: 'idem-restart-0001', body: { name: 'Other', site_type: 'corporate' } });
 assert.equal(conflict.status, 409);
 const store = app2.store;
 assert.equal(await store.membership(site.id, s1.body.user.id), 'owner');
 assert.equal((await store.getSettings(site.id)).version, 1);
 const page = await store.getPage(site.id, 'home');
 assert.equal(page.site_id, site.id);
 assert.equal(page.title, 'Restart Site');
 const idemRow = await store.getIdem('user:' + s1.body.user.id, 'idem-restart-0001');
 assert.equal(idemRow.site_id, site.id);
 db2.close();
});

test('createSite batch rolls back all rows on failure, then retries cleanly', needsSqlite, async (t) => {
 const path = tmpDb(t);
 const db = openD1(path);
 db.sqlite.exec(MIGRATION);
 const store = createD1Store({ db });
 const app = createApp({ store });
 const s = await call(app, 'POST', '/auth/signup', { body: { email: 'rollback@example.test', password: 'passw0rd-123' } });
 const cookie = s.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1];
 const csrf = s.headers.get('x-csrf-token');
 db.sqlite.exec("CREATE TRIGGER fail_page BEFORE INSERT ON site_pages BEGIN SELECT RAISE(ABORT, 'injected failure'); END");
 const failed = await call(app, 'POST', '/sites', { cookie, csrf, idem: 'idem-rollback-0001', body: { name: 'Rollback Site', site_type: 'shop' } });
 assert.equal(failed.status, 500);
 const count = (tbl) => Number(db.sqlite.prepare('SELECT COUNT(*) AS c FROM ' + tbl).get().c);
 assert.equal(count('sites'), 0);
 assert.equal(count('site_members'), 0);
 assert.equal(count('site_settings'), 0);
 assert.equal(count('site_pages'), 0);
 assert.equal(count('idempotency_keys'), 0);
 db.sqlite.exec('DROP TRIGGER fail_page');
 const ok = await call(app, 'POST', '/sites', { cookie, csrf, idem: 'idem-rollback-0001', body: { name: 'Rollback Site', site_type: 'shop' } });
 assert.equal(ok.status, 201, JSON.stringify(ok.body));
 assert.equal(count('sites'), 1);
 assert.equal(count('site_members'), 1);
 assert.equal(count('site_settings'), 1);
 assert.equal(count('site_pages'), 1);
 db.close();
});

test('D1 store keeps tenant data isolated per site_id', needsSqlite, async (t) => {
 const path = tmpDb(t);
 const db = openD1(path);
 db.sqlite.exec(MIGRATION);
 const store = createD1Store({ db });
 const app = createApp({ store });
 const a = await call(app, 'POST', '/auth/signup', { body: { email: 'a@example.test', password: 'passw0rd-123' } });
 const b = await call(app, 'POST', '/auth/signup', { body: { email: 'b@example.test', password: 'passw0rd-123' } });
 const ca = a.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], sa = a.headers.get('x-csrf-token');
 const cb = b.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], sb = b.headers.get('x-csrf-token');
 const siteA = (await call(app, 'POST', '/sites', { cookie: ca, csrf: sa, idem: 'idem-a-000001', body: { name: 'Site A', site_type: 'corporate' } })).body.site;
 const siteB = (await call(app, 'POST', '/sites', { cookie: cb, csrf: sb, idem: 'idem-b-000001', body: { name: 'Site B', site_type: 'shop' } })).body.site;
 assert.notEqual(siteA.id, siteB.id);
 assert.equal(await store.membership(siteB.id, a.body.user.id), null);
 assert.equal((await call(app, 'GET', '/sites/' + siteB.id, { cookie: ca })).status, 404);
 assert.equal((await call(app, 'PATCH', '/sites/' + siteB.id, { cookie: ca, csrf: sa, body: { name: 'hacked' } })).status, 404);
 assert.equal((await store.getPage(siteB.id, 'home')).title, 'Site B');
 assert.equal((await store.listPages(siteA.id)).length, 1);
 await store.addMember(siteA.id, b.body.user.id, 'viewer');
 assert.equal((await call(app, 'GET', '/sites/' + siteA.id, { cookie: cb })).status, 200);
 assert.equal((await call(app, 'PATCH', '/sites/' + siteA.id, { cookie: cb, csrf: sb, body: { name: 'no' } })).status, 403);
 db.close();
});
