// Site package import: validation, D1/R2 adapter, and authenticated HTTP handler.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED = /^(data\/(site\.json|settings\.json|pages\.ndjson|modules\.ndjson|categories\.ndjson|products\.ndjson|orders\.ndjson|order_items\.ndjson|releases\.ndjson|domains\.ndjson)|media\/media\.json|media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[A-Za-z0-9][A-Za-z0-9._-]{0,80})$/i;
const MEDIA_EXT = { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'image/webp': ['webp'], 'image/gif': ['gif'] };
function mediaTypeOk(bytes, mime) {
if (mime === 'image/png') return bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
if (mime === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
if (mime === 'image/gif') return bytes.length >= 6 && String.fromCharCode(...bytes.slice(0, 6)).match(/^GIF8[79]a$/) !== null;
if (mime === 'image/webp') return bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP';
return false;
}
export class ImportError extends Error {
constructor(code, status = 422, message = 'import rejected') { super(message); this.code = code; this.status = status; }
}
const enc = new TextEncoder();
export async function sha256Hex(data) {
const b = typeof data === 'string' ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
const h = new Uint8Array(await crypto.subtle.digest('SHA-256', b));
return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export function canonicalJson(v) {
if (Array.isArray(v)) return '[' + v.map(canonicalJson).join(',') + ']';
if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map((k) => JSON.stringify(k) + ':' + canonicalJson(v[k])).join(',') + '}';
return JSON.stringify(v);
}
function safePath(p) {
if (typeof p !== 'string' || p.length > 300 || p.startsWith('/') || p.includes('\\') || p.includes('..') || /[\u0000-\u001f\u007f]/.test(p) || !ALLOWED.test(p)) throw new ImportError('E-CONTAINER', 400);
return p;
}
function decodeBase64(s, max) {
if (typeof s !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4) throw new ImportError('E-CONTAINER', 400);
const bin = atob(s);
if (bin.length > max) throw new ImportError('E-CONTAINER', 413, 'container too large');
const out = new Uint8Array(bin.length);
for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
return out;
}
function parseNdjson(text, code) {
const out = [];
for (const line of text.split('\n')) {
if (!line.trim()) continue;
try { out.push(JSON.parse(line)); } catch { throw new ImportError(code, 400, 'invalid data'); }
}
return out;
}
export async function validateImportPackage({ manifest, files, verifySignature, maxBytes = 8 * 1024 * 1024 } = {}) {
if (!manifest || manifest.format !== 'mve.site-package' || typeof manifest.site?.site_id !== 'string' || !UUID.test(manifest.site.site_id)) throw new ImportError('E-MANIFEST', 400);
if (manifest.schema_version?.major !== 1 || manifest.schema_version?.minor !== 0) throw new ImportError('E-VERSION', 400);
if (manifest.encryption && manifest.encryption !== 'none') throw new ImportError('E-DECRYPT', 422);
if (!manifest.signature || typeof manifest.signature.alg !== 'string' || typeof manifest.signature.key_id !== 'string' || typeof verifySignature !== 'function') throw new ImportError('E-SIGNATURE', 400);
if (!Array.isArray(manifest.files) || manifest.files.length === 0 || manifest.files.length > 64) throw new ImportError('E-CONTAINER', 400);
if (!files || typeof files !== 'object' || Array.isArray(files)) throw new ImportError('E-CONTAINER', 400);
const map = new Map();
let total = 0;
for (const f of manifest.files) {
const path = safePath(f?.path);
if (map.has(path)) throw new ImportError('E-CONTAINER', 400);
if (typeof f.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(f.sha256) || !Number.isInteger(f.bytes) || f.bytes < 0) throw new ImportError('E-CHECKSUM', 400, 'invalid');
if (typeof files[path] !== 'string') throw new ImportError('E-CHECKSUM', 400);
const data = decodeBase64(files[path], maxBytes);
total += data.length;
if (total > maxBytes || data.length !== f.bytes || (await sha256Hex(data)) !== f.sha256) throw new ImportError('E-CHECKSUM', 400);
map.set(path, data);
}
for (const k of Object.keys(files)) if (!map.has(k)) throw new ImportError('E-CONTAINER', 400);
const sigPayload = { ...manifest }; if (sigPayload.signature && typeof sigPayload.signature === 'object') sigPayload.signature = { ...sigPayload.signature }; delete sigPayload.signature.value;
const manifestSha256 = await sha256Hex(canonicalJson(sigPayload));
let sigOk = false;
try { sigOk = await verifySignature(manifestSha256, manifest.signature); } catch { sigOk = false; }
if (!sigOk) throw new ImportError('E-SIGNATURE', 400, 'bad signature');
const siteId = manifest.site.site_id, dec = new TextDecoder();
const records = { pages: [], settings: [], media: [] };
for (const [path, data] of map) {
if (path.startsWith('data/')) {
if (path === 'data/site.json') {
let s; try { s = JSON.parse(dec.decode(data)); } catch { throw new ImportError('E-SCOPE', 422); }
if (s.site_id !== siteId) throw new ImportError('E-SCOPE', 422, 'cross tenant');
} else if (path === 'data/settings.json') {
let s; try { s = JSON.parse(dec.decode(data)); } catch { throw new ImportError('E-SCOPE', 422); }
if (s.site_id !== siteId) throw new ImportError('E-SCOPE', 422, 'cross tenant');
records.settings.push(s);
} else if (path.endsWith('.ndjson')) {
const rows = parseNdjson(dec.decode(data), 'E-SCOPE');
for (const r of rows) {
if (!r || r.site_id !== siteId) throw new ImportError('E-SCOPE', 422, 'cross tenant');
if (path === 'data/pages.ndjson') records.pages.push(r);
}
}
} else if (path === 'media/media.json') {
let list; try { list = JSON.parse(dec.decode(data)); } catch { throw new ImportError('E-MEDIA', 422); }
if (!Array.isArray(list)) throw new ImportError('E-MEDIA', 422);
for (const m of list) {
if (!m || typeof m.media_id !== 'string' || !UUID.test(m.media_id) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(m.media_id) || typeof m.original_name !== 'string' || m.original_name.includes('..') || /[\u0000-\u001f]/.test(m.original_name)) throw new ImportError('E-MEDIA', 422);
if (!Object.prototype.hasOwnProperty.call(MEDIA_EXT, m.mime_type)) throw new ImportError('E-MEDIA', 422);
const prefix = `media/${m.media_id}/`;
const hits = [...map.entries()].filter(([p]) => p.startsWith(prefix));
if (hits.length !== 1) throw new ImportError('E-MEDIA', 422);
const hit = hits[0];
const ext = hit[0].slice(hit[0].lastIndexOf('.') + 1).toLowerCase();
if (!MEDIA_EXT[m.mime_type].includes(ext) || m.size_bytes !== hit[1].length || !mediaTypeOk(hit[1], m.mime_type) || (await sha256Hex(hit[1])) !== m.sha256) throw new ImportError('E-MEDIA', 422);
records.media.push({ ...m, path: hit[0], bytes: hit[1] });
}
for (const [p] of map) if (p.startsWith('media/') && p !== 'media/media.json' && !list.some((m) => p.startsWith(`media/${m.media_id}/`))) throw new ImportError('E-MEDIA', 422);
}
}
return { manifest, files: map, records, counts: { pages: records.pages.length, settings: records.settings.length, media: records.media.length }, manifestSha256 };
}
export function createD1R2ImportAdapter({ db, bucket, newId = () => crypto.randomUUID(), now = () => new Date().toISOString() } = {}) {
const run = (sql, ...args) => db.prepare(sql).bind(...args).run();
const first = async (sql, ...args) => (await db.prepare(sql).bind(...args).first()) || null;
return {
async findSite(siteId) { return first('SELECT id, public_slug, status FROM sites WHERE id=?1 AND deleted_at IS NULL', siteId); },
async isOwner(siteId, userId) { const r = await first("SELECT role FROM site_members WHERE site_id=?1 AND user_id=?2 AND role='owner' AND status='active' AND deleted_at IS NULL", siteId, userId); return !!r; },
async hasData(siteId) {
const p = await first('SELECT COUNT(*) AS n FROM site_pages WHERE site_id=?1 AND deleted_at IS NULL', siteId);
const m = await first('SELECT COUNT(*) AS n FROM media_assets WHERE site_id=?1 AND deleted_at IS NULL', siteId);
if (await first('SELECT 1 AS x FROM site_settings WHERE site_id=?1', siteId)) return true;
return Number(p?.n || 0) + Number(m?.n || 0) > 0;
},
async applyImport({ siteId, actorId, pkg }) {
const created = [], stmts = [], at = now();
for (const m of pkg.records.media) {
const id = newId(), key = `sites/${siteId}/private/import/${id}/1/original.${String(m.mime_type || '').split('/')[1] === 'jpeg' ? 'jpg' : 'bin'}`;
await bucket.put(key, m.bytes, { httpMetadata: { contentType: m.mime_type } });
created.push(key);
stmts.push(db.prepare('INSERT INTO media_assets (id, site_id, storage_key, original_name, mime_type, size_bytes, checksum, width, height, status, created_by, created_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12)').bind(id, siteId, key, m.original_name.slice(0, 255), m.mime_type, m.bytes.length, m.sha256, m.width || null, m.height || null, 'active', actorId, at));
}
for (const s of pkg.records.settings) stmts.push(db.prepare('INSERT INTO site_settings (site_id, settings_json, version, updated_at) VALUES (?1,?2,?3,?4)').bind(siteId, JSON.stringify(s.settings_json || {}), s.version || 1, s.updated_at || at));
for (const p of pkg.records.pages) {
const content = JSON.stringify(p.content_json || {});
stmts.push(db.prepare('INSERT INTO site_pages (id, site_id, slug, title, content_json, status, version, updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?8)').bind(newId(), siteId, p.slug, p.title, content, p.status || 'draft', p.version || 1, p.updated_at || at));
}
try { if (stmts.length) await db.batch(stmts); }
catch (e) { for (const k of created) await bucket.delete?.(k).catch?.(() => {}); throw e; }
return { pages: pkg.counts.pages, settings: pkg.counts.settings, media: pkg.counts.media };
},
};
}
export function createImportHandler({ adapter, authenticate, verifySignature, audit = async () => {}, log = async () => {}, maxBodyBytes = 9 * 1024 * 1024, requestId = () => crypto.randomUUID() } = {}) {
const json = (status, body) => ({ status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, body: JSON.stringify(body) });
return {
async fetch(req) {
const rid = requestId();
const fail = (status, code) => { log({ request_id: rid, event: 'site.import.rejected', status, code }); return json(status, { error: { code, message: 'import rejected', request_id: rid } }); };
try {
const m = req.method.toUpperCase(), path = new URL(req.url).pathname;
const match = path.match(/^\/api\/v1\/sites\/([0-9a-f-]{36})\/import$/i);
if (!match) return fail(404, 'not_found');
if (m !== 'POST') return fail(405, 'method_not_allowed');
const user = await authenticate(req);
if (!user || !UUID.test(String(user.id || ''))) return fail(401, 'unauthenticated');
const siteId = match[1];
if (!UUID.test(siteId)) return fail(404, 'not_found');
const site = await adapter.findSite(siteId);
if (!site) return fail(404, 'not_found');
if (!(await adapter.isOwner(siteId, user.id))) return fail(403, 'forbidden');
if (!/^application\/json\b/i.test(req.headers.get('content-type') || '')) return fail(415, 'unsupported_media_type');
const text = await req.text();
if (enc.encode(text).length > maxBodyBytes) return fail(413, 'too_large');
let body; try { body = JSON.parse(text); } catch { return fail(400, 'invalid_json'); }
if (!body || typeof body !== 'object') return fail(400, 'invalid_json');
const pkg = await validateImportPackage({ manifest: body.manifest, files: body.files, verifySignature, maxBytes: maxBodyBytes - 1024 * 1024 });
if (await adapter.hasData(siteId)) return fail(409, 'E-CONFLICT');
const result = await adapter.applyImport({ siteId, actorId: user.id, pkg });
await audit({ event: 'site.import.committed', site_id: siteId, actor_id: user.id, package_id: body.manifest.package_id, counts: pkg.counts });
log({ request_id: rid, event: 'site.import.committed', site_id: siteId, package_id: body.manifest.package_id });
return json(201, { imported: true, site_id: siteId, package_id: body.manifest.package_id, counts: result });
} catch (e) {
if (e instanceof ImportError) return fail(e.status, e.code);
log({ request_id: rid, event: 'site.import.failed', code: 'E-INTERNAL' });
return json(500, { error: { code: 'E-INTERNAL', message: 'internal error', request_id: rid } });
}
},
};
}
