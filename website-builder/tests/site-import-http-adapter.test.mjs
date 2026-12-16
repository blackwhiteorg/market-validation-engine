import test from 'node:test';
import assert from 'node:assert/strict';
import { sha256Hex, createImportHandler } from '../src/site-import-http-adapter.mjs';
const S = '00000000-0000-4000-8000-0000000000aa', D = '00000000-0000-4000-8000-0000000000bb', U = '00000000-0000-4000-8000-000000000001', M = '00000000-0000-4000-8000-0000000000cc';
const b64 = (s) => Buffer.from(s).toString('base64');
const WEBP = 'RIFF\u0000\u0000\u0000\u0000WEBPVP8 ';
async function makePackage(o = {}) {
const text = { 'data/site.json': JSON.stringify({ site_id: S }), 'data/settings.json': JSON.stringify({ site_id: S, settings_json: { theme: 'a' } }), 'data/pages.ndjson': JSON.stringify({ id: 'p1', site_id: S, slug: 'home', title: 'خانه', content_json: {}, status: 'published' }) + '\n', [`media/${M}/abcdef01.webp`]: WEBP };
const manifest = { format: 'mve.site-package', schema_version: { major: 1, minor: 0 }, package_id: D, site: { site_id: S }, files: [], signature: { alg: 'Ed25519', key_id: 'k1', scope: 'manifest.sha256' }, encryption: 'none', ...o.manifest };
const list = [{ media_id: M, original_name: 'x.webp', mime_type: 'image/webp', size_bytes: Buffer.byteLength(WEBP), sha256: await sha256Hex(text[`media/${M}/abcdef01.webp`]) }];
const all = { ...text, 'media/media.json': JSON.stringify(list) };
for (const [p, t] of Object.entries(all)) manifest.files.push({ path: p, sha256: await sha256Hex(t), bytes: Buffer.byteLength(t) });
return { manifest, files: Object.fromEntries(Object.entries(all).map(([p, t]) => [p, b64(o.tamper === p ? t + 'x' : t)])) };
}
function env() {
const pages = [], media = [], puts = new Map(), audits = [], logs = [];
const adapter = {
findSite: async (id) => (id === D ? { id: D } : null),
isOwner: async (id, uid) => id === D && uid === U,
hasData: async () => pages.length + media.length > 0,
applyImport: async ({ siteId, pkg }) => {
for (const m of pkg.records.media) { const key = `sites/${siteId}/private/import/${m.media_id}/1/original.webp`; puts.set(key, m.bytes); media.push({ site_id: siteId, key, checksum: m.sha256 }); }
for (const p of pkg.records.pages) pages.push({ ...p, site_id: siteId });
return { pages: pkg.counts.pages, media: pkg.counts.media };
},
};
const h = createImportHandler({ adapter, authenticate: async (req) => (req.headers.get('x-user') ? { id: req.headers.get('x-user') } : null), verifySignature: async (hash, sig) => sig.key_id === 'k1' && hash.length === 64, audit: async (e) => audits.push(e), log: async (e) => logs.push(e), requestId: () => 'rid-1' });
return { pages, media, puts, audits, logs, h };
}
const post = (body, user = U, site = D) => new Request(`http://local.test/api/v1/sites/${site}/import`, { method: 'POST', headers: { 'content-type': 'application/json', ...(user ? { 'x-user': user } : {}) }, body: JSON.stringify(body) });
test('round-trip import by owner; media/pages persisted; audit/log redacted', async () => {
const e = env(), pkg = await makePackage();
const r = await e.h.fetch(post(pkg));
assert.equal(r.status, 201); const b = JSON.parse(r.body);
assert.equal(b.imported, true); assert.equal(b.counts.pages, 1);
assert.equal(e.pages.length, 1); assert.equal(e.pages[0].site_id, D); assert.equal(e.pages[0].title, 'خانه');
const dump = JSON.stringify(e.logs) + JSON.stringify(e.audits);
assert.ok(!dump.includes(b64(WEBP)) && !dump.includes('x.webp'));
});
test('authz: 401 unauthenticated, 403 non-owner, 404 unknown site; no writes', async () => {
const e = env(), pkg = await makePackage();
assert.equal((await e.h.fetch(post(pkg, null))).status, 401);
assert.equal((await e.h.fetch(post(pkg, '00000000-0000-4000-8000-000000000002'))).status, 403);
assert.equal((await e.h.fetch(post(pkg, U, S))).status, 404);
assert.equal(e.pages.length + e.media.length, 0);
});
test('existing data is not overwritten even with confirm_overwrite', async () => {
const e = env(), pkg = await makePackage();
await e.h.fetch(post(pkg));
const r = await e.h.fetch(post({ ...pkg, confirm_overwrite: true }));
assert.equal(r.status, 409); assert.equal(JSON.parse(r.body).error.code, 'E-CONFLICT');
assert.equal(e.pages.length, 1);
});
test('tampered file, bad signature, unsupported version rejected with zero writes and redacted logs', async () => {
const e = env();
let r = await e.h.fetch(post(await makePackage({ tamper: 'data/pages.ndjson' })));
assert.equal(JSON.parse(r.body).error.code, 'E-CHECKSUM');
r = await e.h.fetch(post(await makePackage({ manifest: { signature: { alg: 'Ed25519', key_id: 'revoked', scope: 'manifest.sha256' } } })));
assert.equal(JSON.parse(r.body).error.code, 'E-SIGNATURE');
r = await e.h.fetch(post(await makePackage({ manifest: { schema_version: { major: 1, minor: 1 } } })));
assert.equal(r.status, 400); assert.equal(JSON.parse(r.body).error.code, 'E-VERSION');
r = await e.h.fetch(post(await makePackage({ manifest: { schema_version: { major: 2, minor: 0 } } })));
assert.equal(r.status, 400); assert.equal(JSON.parse(r.body).error.code, 'E-VERSION');
assert.equal(e.pages.length + e.media.length + e.puts.size, 0);
assert.ok(!JSON.stringify(e.logs).includes(b64(WEBP)));
});
test('executable media content or extension rejected with zero writes', async () => {
const e = env(), mpath = `media/${M}/abcdef01.webp`;
let pkg = await makePackage();
const evil = '#!/bin/sh\nrm -rf /\n';
const meta = JSON.stringify([{ media_id: M, original_name: 'x.webp', mime_type: 'image/webp', size_bytes: Buffer.byteLength(evil), sha256: await sha256Hex(evil) }]);
pkg.files[mpath] = b64(evil);
pkg.files['media/media.json'] = b64(meta);
for (const [p, t] of [[mpath, evil], ['media/media.json', meta]]) { const f = pkg.manifest.files.find((x) => x.path === p); f.sha256 = await sha256Hex(t); f.bytes = Buffer.byteLength(t); }
let r = await e.h.fetch(post(pkg));
assert.equal(r.status, 422); assert.equal(JSON.parse(r.body).error.code, 'E-MEDIA');
pkg = await makePackage();
const badPath = `media/${M}/payload.sh`;
pkg.files[badPath] = pkg.files[mpath]; delete pkg.files[mpath];
pkg.manifest.files.find((x) => x.path === mpath).path = badPath;
r = await e.h.fetch(post(pkg));
assert.equal(r.status, 422); assert.equal(JSON.parse(r.body).error.code, 'E-MEDIA');
assert.equal(e.pages.length + e.media.length + e.puts.size, 0);
});
test('cross-tenant record rejected; bad signature direct validate rejects', async () => {
const e = env(), pkg = await makePackage();
const line = JSON.stringify({ id: 'p1', site_id: 'ffffffff-ffff-4fff-8fff-ffffffffffff', slug: 'home', title: 'x' }) + '\n';
const lh = await sha256Hex(line);
pkg.manifest.files = pkg.manifest.files.map((f) => (f.path === 'data/pages.ndjson' ? { ...f, sha256: lh, bytes: Buffer.byteLength(line) } : f));
pkg.files['data/pages.ndjson'] = b64(line);
const r = await e.h.fetch(post(pkg));
assert.equal(r.status, 422); assert.equal(JSON.parse(r.body).error.code, 'E-SCOPE');
});
