const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = new Set(['public', 'preview']);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const bad = (code, message) => { const e = new Error(message); e.code = code; return e; };
export function normalizeHost(h) {
if (typeof h !== 'string' || !h || h.length > 253) throw bad('invalid_host', 'invalid host');
const v = h.toLowerCase().replace(/\.$/, '');
if (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::\d{1,5})?$/.test(v)) throw bad('invalid_host', 'invalid host');
return v;
}
export function normalizePath(p) {
if (typeof p !== 'string' || !p || p.length > 1024 || p.includes('\\') || /[\u0000-\u001f\u007f]/.test(p)) throw bad('invalid_path', 'invalid path');
if (!p.startsWith('/') || p.includes('//')) throw bad('invalid_path', 'invalid path');
const out = [];
for (const seg of p.split('/')) {
if (seg === '..' || seg === '.') throw bad('invalid_path', 'invalid path');
if (seg && !/^[a-z0-9._~-]+$/i.test(seg)) throw bad('invalid_path', 'invalid path');
out.push(seg);
}
return out.join('/') || '/';
}
export function cacheKey({ siteId, version, mode, host, path }) {
if (!UUID.test(String(siteId || ''))) throw bad('invalid_site', 'invalid site');
if (!Number.isInteger(version) || version < 1) throw bad('invalid_version', 'invalid version');
if (!MODES.has(mode)) throw bad('invalid_mode', 'invalid mode');
return `${mode === 'preview' ? 'preview' : 'public'}|${siteId}|v${version}|${normalizeHost(host)}|${normalizePath(path)}`;
}
export function createMemoryCache(limit = 500) {
const map = new Map();
return {
get(k) { return map.get(k) ?? null; },
set(k, value) { if (map.size >= limit && !map.has(k)) map.delete(map.keys().next().value); map.set(k, value); },
delete(k) { return map.delete(k); },
deletePrefix(prefix) { let n = 0; for (const k of map.keys()) if (k.startsWith(prefix)) { map.delete(k); n++; } return n; },
size() { return map.size; },
};
}
export function invalidate(cache, { siteId, version, mode } = {}) {
if (!UUID.test(String(siteId || ''))) throw bad('invalid_site', 'invalid site');
if (mode !== undefined && !MODES.has(mode)) throw bad('invalid_mode', 'invalid mode');
if (version !== undefined && (!Number.isInteger(version) || version < 1)) throw bad('invalid_version', 'invalid version');
let n = 0;
for (const m of (mode === undefined ? ['public', 'preview'] : [mode])) {
n += cache.deletePrefix(`${m}|${siteId}|${version === undefined ? '' : `v${version}|`}`);
}
return n;
}
const PUBLIC_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=300, stale-while-revalidate=60' };
const PRIVATE_HEADERS = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' };
function siteCheck(site, page) {
if (!site || !UUID.test(String(site.id || '')) || !Number.isInteger(site.version) || site.version < 1) throw bad('invalid_site', 'invalid site');
if (page && page.site_id !== site.id) throw bad('cross_site', 'page belongs to another site');
if (page) normalizePath('/' + String(page.slug || '').replace(/^\/+/, ''));
}
function pageUrl(site, host, path) {
return `https://${site.primary_host ? normalizeHost(site.primary_host) : normalizeHost(host)}${normalizePath(path)}`;
}
function seoOf(site, page, host, mode = 'public') {
siteCheck(site, page);
if (!page || typeof page.title !== 'string' || !page.title.trim() || page.title.length > 160) throw bad('invalid_page', 'invalid title');
const desc = typeof page.description === 'string' ? page.description.trim().slice(0, 300) : '';
const path = normalizePath('/' + String(page.slug || '').replace(/^\/+/, ''));
const canonical = page.canonical ? String(page.canonical) : pageUrl(site, host, path);
if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?(?:\/[^\s"'<>]*)?$/i.test(canonical) || canonical.includes('..')) throw bad('invalid_canonical', 'invalid canonical');
const hostName = normalizeHost(host);
return { title: page.title.trim(), description: desc, canonical, host: hostName, path, robots: mode === 'preview' || page.noindex || page.status !== 'published' ? 'noindex,nofollow' : 'index,follow' };
}
export function renderSeo({ site, page, host, mode = 'public' }) {
if (mode === 'preview' && page && page.status === 'published' && page.noindex === false) throw bad('preview_leak', 'preview cannot opt into indexing');
const s = seoOf(site, page, host, mode);
return `<title>${esc(s.title)}</title>\n<meta name="description" content="${esc(s.description)}">\n<link rel="canonical" href="${esc(s.canonical)}">\n<meta name="robots" content="${s.robots}">\n<meta property="og:title" content="${esc(s.title)}">\n<meta property="og:description" content="${esc(s.description)}">\n<meta property="og:url" content="${esc(s.canonical)}">`;
}
export function assetMap({ site, page, assets, mediaBase, host }) {
siteCheck(site, page);
if (!Array.isArray(assets)) throw bad('invalid_assets', 'assets required');
const base = mediaBase ? String(mediaBase).replace(/\/+$/, '') : '';
if (base && !/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._~/-]*)?$/i.test(base)) throw bad('invalid_media_base', 'invalid media base');
const ids = new Set(Array.isArray(page.asset_ids) ? page.asset_ids : []);
const allowed = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/avif']);
const out = new Map();
for (const a of assets) {
if (!a || a.site_id !== site.id || a.status !== 'active' || a.visibility !== 'public' || !ids.has(a.id)) continue;
if (!allowed.has(a.mime_type) || typeof a.storage_key !== 'string') continue;
const key = a.storage_key;
if (!key.startsWith(`sites/${site.id}/public/${a.id}/${a.version}/`) || key.includes('..') || key.includes('\\') || /[\u0000-\u001f]/.test(key)) continue;
const variants = Array.isArray(a.variants) ? a.variants.filter((v) => /^(w480|w960|w1600)$/.test(v) && Number.isInteger(a.version)).map((v) => ({ w: Number(v.slice(1)), key: `sites/${site.id}/public/${a.id}/${a.version}/v${v}.${String(a.ext || 'webp').replace(/^[^a-z0-9]/gi, '')}` })) : [];
const urlOf = (k) => `${base || ''}/${k.split('/').map(encodeURIComponent).join('/')}`;
const src = urlOf(key);
const srcset = variants.length ? variants.map((v) => `${urlOf(v.key)} ${v.w}w`).join(', ') : '';
const w = Number.isInteger(a.width) && a.width > 0 ? a.width : null, h = Number.isInteger(a.height) && a.height > 0 ? a.height : null;
out.set(a.id, `<img src="${esc(src)}"${srcset ? ` srcset="${esc(srcset)}" sizes="(max-width: 600px) 100vw, 960px"` : ''}${w ? ` width="${w}"` : ''}${h ? ` height="${h}"` : ''} alt="${esc(a.alt || '')}" loading="lazy" decoding="async">`);
}
return out;
}
export function renderPage({ site, page, host, mode = 'public', assets = [], mediaBase = '', body = '' }) {
siteCheck(site, page);
if (!MODES.has(mode)) throw bad('invalid_mode', 'invalid mode');
if (page.status !== 'published' && mode !== 'preview') throw bad('not_published', 'not published');
const imgs = assetMap({ site, page, assets, mediaBase, host });
const imageHtml = (page.asset_ids || []).map((id) => imgs.get(id)).filter(Boolean).join('\n');
const seo = renderSeo({ site, page, host, mode });
const safeBody = String(body || '').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '').replace(/javascript:/gi, '');
return `<!doctype html>\n<html lang="${esc(site.language || 'fa')}" dir="rtl">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n${seo}\n</head>\n<body>\n<main>\n<h1>${esc(page.title)}</h1>\n${imageHtml}\n${safeBody}\n</main>\n</body>\n</html>`;
}
export function renderSitemap({ site, pages, host }) {
if (!site || !UUID.test(String(site.id || '')) || site.status !== 'published') throw bad('not_published', 'site not published');
if (!Array.isArray(pages)) throw bad('invalid_pages', 'pages required');
const urls = [];
for (const p of pages) {
if (!p || p.site_id !== site.id || p.status !== 'published' || p.noindex === true) continue;
const path = normalizePath('/' + String(p.slug || '').replace(/^\/+/, ''));
urls.push(`<url><loc>${esc(pageUrl(site, host, path))}</loc></url>`);
}
return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
}
export function renderRobots({ site, host, mode = 'public' }) {
if (!site || !UUID.test(String(site.id || ''))) throw bad('invalid_site', 'invalid site');
const h = normalizeHost(host);
if (mode === 'preview') return 'User-agent: *\nDisallow: /\n';
return `User-agent: *\nAllow: /\nSitemap: https://${site.primary_host ? normalizeHost(site.primary_host) : h}/sitemap.xml\n`;
}
export function errorResponse(status) {
const s = status === 404 ? 404 : 500;
const h = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' };
const t = s === 404 ? 'صفحه پیدا نشد' : 'خطای موقت سرور';
return { status: s, headers: h, body: `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${t}</title></head><body><main><h1>${t}</h1><p>${s === 404 ? 'نشانی درخواستی در این سایت وجود ندارد.' : 'لطفاً کمی بعد دوباره تلاش کنید.'}</p></main></body></html>` };
}
export function handleRender({ site, page, host, mode = 'public', path, cache, assets = [], mediaBase = '', body = '', routeHost, maxVersion } = {}) {
try {
if (!site || (routeHost && normalizeHost(routeHost) !== normalizeHost(host))) throw bad('host_mismatch', 'host mismatch');
const key = cacheKey({ siteId: site?.id, version: site?.version, mode, host, path: path ?? ('/' + (page?.slug || '')) });
if (maxVersion && site.version > maxVersion) throw bad('stale_version', 'stale version');
if (cache && mode === 'public') {
const hit = cache.get(key);
if (hit) return { ...hit, headers: { ...hit.headers, 'x-cache': 'HIT' }, key };
const bodyHtml = renderPage({ site, page, host, mode, assets, mediaBase, body });
const res = { status: 200, headers: { ...PUBLIC_HEADERS, 'x-render-site': site.id, 'x-render-version': String(site.version) }, body: bodyHtml };
cache.set(key, res);
return { ...res, headers: { ...res.headers, 'x-cache': 'MISS' }, key };
}
const bodyHtml = renderPage({ site, page, host, mode, assets, mediaBase, body });
return { status: 200, headers: { ...PRIVATE_HEADERS, 'x-render-site': site.id, 'x-render-version': String(site.version) }, body: bodyHtml, key };
} catch (e) {
if (e.code === 'not_published' || e.code === 'invalid_path' || e.code === 'cross_site') return errorResponse(404);
return errorResponse(500);
}
}
