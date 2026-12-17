// Cloudflare Worker entrypoint for website-builder (offline-tested; no deploy here).
// Composes existing API, host resolver, preview access and renderer modules. Missing
// bindings or adapters fail closed without leaking stack, env values or tokens.
import { createApp } from './api.mjs';
import { createD1HybridStore } from './d1-hybrid-store.mjs';
import { createHostResolver } from './host-resolver.mjs';
import { createPreviewAccessService, PREVIEW_HEADERS } from './preview-access.mjs';
import { createMemoryCache, errorResponse, handleRender } from './renderer-assets-seo-cache.mjs';

const DEFAULT_ALLOWED_HOSTS = ['sites.chabooksaz.ir'];
const PUBLIC_EXTRA = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin' };
const PREVIEW_EXTRA = {
  'cache-control': PREVIEW_HEADERS['Cache-Control'],
  'x-robots-tag': PREVIEW_HEADERS['X-Robots-Tag'],
  'referrer-policy': PREVIEW_HEADERS['Referrer-Policy'],
  'x-content-type-options': 'nosniff',
};
const TOKEN_PATH = /^\/p\/([a-f0-9]{64})(?:\/(.*))?$/;
const SEG = /^[a-z0-9._-]{1,128}$/i;

function normHost(h) {
  if (typeof h !== 'string') return '';
  let s = h.trim().toLowerCase().replace(/\.$/, '');
  const m = s.match(/^(.*):(\d+)$/);
  if (m) s = m[1];
  if (!s || /[/\\@\s]/.test(s)) return '';
  return s;
}
function parseHosts(v) {
  let list = v;
  if (typeof v === 'string') list = v.split(',');
  if (!Array.isArray(list)) return DEFAULT_ALLOWED_HOSTS;
  const out = list.map(normHost).filter(Boolean);
  return out.length ? out : DEFAULT_ALLOWED_HOSTS;
}
function headersWith(base, extra) {
  const h = new Headers(base || {});
  for (const [k, val] of Object.entries(extra || {})) if (!h.has(k)) h.set(k, val);
  return h;
}
function jsonError(status, code, extraHeaders = {}) {
  const h = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  for (const [k, v] of Object.entries(extraHeaders)) h.set(k, v);
  return new Response(JSON.stringify({ error: { code, message: code === 'not_found' ? 'not found' : code === 'method_not_allowed' ? 'method not allowed' : 'service unavailable' } }), { status, headers: h });
}
function safeHtml(status, message, extraHeaders = {}) {
  const t = status === 404 ? 'صفحه پیدا نشد' : 'خطای موقت سرور';
  const body = `<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><meta name="robots" content="noindex"><title>${t}</title></head><body><main><h1>${t}</h1><p>${message}</p></main></body></html>`;
  const h = headersWith({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }, { ...PUBLIC_EXTRA, ...extraHeaders });
  return new Response(body, { status, headers: h });
}
function htmlResult(result, extraHeaders = {}) {
  const headers = headersWith({ ...result.headers, 'x-content-type-options': 'nosniff' }, extraHeaders);
  return new Response(result.body ?? null, { status: result.status || 500, headers });
}
function methodNotAllowed(preview) {
  const base = preview ? PREVIEW_EXTRA : PUBLIC_EXTRA;
  const h = headersWith({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', allow: 'GET, HEAD' }, base);
  return new Response(JSON.stringify({ error: { code: 'method_not_allowed', message: 'method not allowed' } }), { status: 405, headers: h });
}
function notFound(preview) {
  if (preview) return htmlResult(errorResponse(404), PREVIEW_EXTRA);
  return htmlResult(errorResponse(404), PUBLIC_EXTRA);
}
function unavailable(preview) {
  if (preview) return safeHtml(503, 'سرویس پیش‌نمایش در دسترس نیست.', { ...PREVIEW_EXTRA, 'cache-control': 'private, no-store' });
  return safeHtml(503, 'سرویس در دسترس نیست.');
}
function previewErrorPage() {
  return htmlResult(errorResponse(404), PREVIEW_EXTRA);
}
const hasPreviewStore = (s) => !!s && ['membership', 'releases', 'saveToken', 'tokenByHash', 'revokeToken', 'revokeRelease', 'assets'].every((n) => typeof s[n] === 'function');
const hasRoutingStore = (s) => !!s && ['findPublicSite', 'findPublishedPage'].every((n) => typeof s[n] === 'function');

function previewRoute(pathname) {
  const m = pathname.match(TOKEN_PATH);
  if (!m) return null;
  const token = m[1], rest = m[2] || '';
  if (rest === '') return { token, kind: 'page', slug: 'home', pagePath: '/home' };
  if (/[\\?#%]/.test(rest) || rest.includes('//') || rest.split('/').some((s) => s === '.' || s === '..')) return null;
  if (rest === 'assets' || rest.startsWith('assets/')) {
    const assetPath = rest.slice(rest.indexOf('/') + 1);
    return assetPath ? { token, kind: 'asset', assetPath } : null;
  }
  const segs = rest.split('/').filter(Boolean);
  if (!segs.length || segs.some((s) => !SEG.test(s))) return null;
  return { token, kind: 'page', slug: segs[segs.length - 1], pagePath: '/' + segs.join('/') };
}

export function createWorker(options = {}) {
  let cachedEnv = null, cachedRes = null;
  const logger = typeof options.logger === 'function' ? options.logger : (entry) => { try { console.log(JSON.stringify(entry)); } catch {} };
  function resources(env) {
    if (cachedEnv === env && cachedRes) return cachedRes;
    const allowedHosts = parseHosts(options.allowedHosts ?? env.ALLOWED_HOSTS);
    const now = options.now || (() => new Date());
    const store = options.store || (env.DB ? createD1HybridStore({ db: env.DB, now: () => now().toISOString() }) : null);
    let app = options.app || null;
    if (!app && store) app = createApp({ store, now });
    const routingStore = options.routingStore || (hasRoutingStore(store) ? store : null);
    const previewStore = options.previewStore || (hasPreviewStore(store) ? store : null);
    const resolver = options.resolver || (routingStore ? createHostResolver({ store: routingStore, allowedHosts, now }) : null);
    let previewService = options.previewService || null;
    if (!previewService && previewStore) {
      try { previewService = createPreviewAccessService({ store: previewStore, now }); } catch { previewService = null; }
    }
    const cache = options.cache || createMemoryCache();
    const media = options.media || (env.MEDIA && typeof env.MEDIA.get === 'function' ? env.MEDIA : null);
    const mediaBase = options.mediaBase ?? (typeof env.MEDIA_PUBLIC_BASE === 'string' ? env.MEDIA_PUBLIC_BASE : '');
    cachedEnv = env;
    cachedRes = { allowedHosts: new Set(allowedHosts), app, routingStore, previewStore, resolver, previewService, cache, media, mediaBase };
    return cachedRes;
  }
  const allowed = (res, host) => res.allowedHosts.has(normHost(host));
  const requestHost = (request) => {
    const uh = request.headers.get('host');
    if (uh) return uh;
    try { return new URL(request.url).host; } catch { return ''; }
  };
  function withHead(request, response) {
    if (request.method !== 'HEAD' || !response.body) return response;
    return new Response(null, { status: response.status, statusText: response.statusText, headers: response.headers });
  }
  async function handleHealth(request) {
    if (!['GET', 'HEAD'].includes(request.method)) return methodNotAllowed(false);
    return withHead(request, new Response(JSON.stringify({ ok: true, status: 'ok' }), {
      status: 200, headers: headersWith({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }, PUBLIC_EXTRA),
    }));
  }
  async function handleApi(request, res) {
    if (!res.app) return jsonError(503, 'service_unavailable');
    try {
      const response = await res.app.fetch(request);
      const headers = headersWith(response.headers, PUBLIC_EXTRA);
      return withHead(request, new Response(response.body, { status: response.status, statusText: response.statusText, headers }));
    } catch {
      return jsonError(500, 'internal_error');
    }
  }
  async function previewContentFor(res, view, slug, host) {
    let content = null;
    if (typeof options.loadPreviewContent === 'function') {
      content = await options.loadPreviewContent({ view, slug, host });
    } else if (res.previewStore && typeof res.previewStore.findPreviewPage === 'function') {
      content = await res.previewStore.findPreviewPage(view.site_id, view.release_id, slug);
    } else {
      return { unavailable: true };
    }
    if (!content) return { missing: true };
    const page = content.page || content;
    const site = content.site || { id: view.site_id, version: view.version_no, primary_host: host };
    let assets = content.assets;
    if (!assets && res.previewStore && typeof res.previewStore.assets === 'function') {
      try { assets = await res.previewStore.assets(view.site_id, view.release_id); } catch { assets = []; }
    }
    return { site, page, assets: assets || [], body: content.body || '' };
  }
  async function handlePreview(request, url, res) {
    const route = previewRoute(url.pathname);
    if (!route) return previewErrorPage();
    if (!['GET', 'HEAD'].includes(request.method)) return methodNotAllowed(true);
    if (!allowed(res, requestHost(request))) return previewErrorPage();
    if (!res.previewService) return unavailable(true);
    const host = normHost(requestHost(request));
    try {
      if (route.kind === 'asset') {
        const asset = await res.previewService.resolvePreviewAsset({ token: route.token, assetPath: route.assetPath });
        let body = asset.body;
        if ((body === undefined || body === null || body === '') && res.media) {
          let key = asset.storage_key || null;
          if (!key && res.previewStore && typeof res.previewStore.assets === 'function') {
            const rows = await res.previewStore.assets(asset.site_id, asset.release_id);
            const row = Array.isArray(rows) ? rows.find((r) => r && r.path === route.assetPath) : null;
            key = row && row.storage_key ? row.storage_key : null;
          }
          if (key) {
            const obj = await res.media.get(key);
            if (obj && typeof obj.arrayBuffer === 'function') body = await obj.arrayBuffer();
          }
        }
        const headers = headersWith(
          { 'content-type': asset.content_type || 'application/octet-stream', ...PREVIEW_EXTRA },
          { ...PREVIEW_EXTRA }
        );
        for (const [k, v] of Object.entries(asset.headers || {})) {
          if (Object.keys(PREVIEW_EXTRA).some((x) => x.toLowerCase() === k.toLowerCase())) continue;
          headers.set(k, v);
        }
        return withHead(request, new Response(body ?? '', { status: 200, headers }));
      }
      const view = await res.previewService.resolvePreview({ token: route.token });
      const loaded = await previewContentFor(res, view, route.slug, host);
      if (loaded.unavailable) return unavailable(true);
      if (loaded.missing) return previewErrorPage();
      if (!loaded.page || loaded.page.site_id !== view.site_id) return previewErrorPage();
      const rendered = handleRender({
        site: loaded.site, page: loaded.page, host, mode: 'preview', path: route.pagePath,
        assets: loaded.assets, body: loaded.body, routeHost: host,
      });
      return withHead(request, htmlResult(rendered, { ...PREVIEW_EXTRA, 'cache-control': 'private, no-store' }));
    } catch (err) {
      if (err && (err.status === 404 || err.status === 403)) return previewErrorPage();
      return safeHtml(500, 'خطای موقت سرور', { ...PREVIEW_EXTRA, 'cache-control': 'private, no-store' });
    }
  }
  async function publicContentFor(res, hit, host) {
    if (typeof options.loadPublicContent === 'function') {
      return await options.loadPublicContent({ hit, host });
    }
    const store = res.routingStore;
    if (!store || typeof store.findPublishedPage !== 'function') return null;
    const page = await store.findPublishedPage(hit.site_id, hit.release_id, hit.page_slug);
    if (!page) return null;
    let assets = [];
    const assetStore = (res.previewStore && typeof res.previewStore.assets === 'function') ? res.previewStore : store;
    if (typeof assetStore.assets === 'function') {
      try { assets = await assetStore.assets(hit.site_id, hit.release_id); } catch { assets = []; }
    }
    return { page, site: { id: hit.site_id, version: hit.version_no, primary_host: host }, assets };
  }
  async function handlePublic(request, url, res) {
    if (!['GET', 'HEAD'].includes(request.method)) return methodNotAllowed(false);
    if (!allowed(res, requestHost(request))) return notFound(false);
    if (!res.resolver) return unavailable(false);
    const host = normHost(requestHost(request));
    try {
      const hit = await res.resolver.resolve({ host, path: url.pathname + url.search, method: request.method });
      if (hit.type === 'method_not_allowed') return methodNotAllowed(false);
      if (hit.type !== 'page') return notFound(false);
      if (hit.site_id == null || hit.page_slug == null || hit.page_path == null) return notFound(false);
      const loaded = await publicContentFor(res, hit, host);
      if (!loaded || !loaded.page) return notFound(false);
      if (loaded.page.site_id !== hit.site_id) return notFound(false);
      const site = loaded.site || { id: hit.site_id, version: hit.version_no, primary_host: host };
      const mediaBase = options.mediaBase ?? (typeof res.mediaBase === 'string' ? res.mediaBase : '');
      const rendered = handleRender({
        site, page: loaded.page, host, mode: 'public', path: hit.page_path, cache: res.cache,
        assets: loaded.assets || [], mediaBase, body: loaded.body || '', routeHost: host,
      });
      const response = htmlResult(rendered, PUBLIC_EXTRA);
      return withHead(request, response);
    } catch {
      return safeHtml(500, 'خطای موقت سرور');
    }
  }
  function classify(pathname) {
    if (pathname === '/health') return 'health';
    if (pathname === '/api/v1' || pathname.startsWith('/api/v1/')) return 'api';
    if (pathname === '/p' || pathname.startsWith('/p/')) return 'preview';
    if (pathname === '/s' || pathname.startsWith('/s/')) return 'public';
    return 'unknown';
  }
  async function dispatch(request, res) {
    let url;
    try { url = new URL(request.url); } catch { return jsonError(404, 'not_found'); }
    const route = classify(url.pathname);
    if (route === 'health') return handleHealth(request);
    if (route === 'api') {
      if (!allowed(res, requestHost(request))) return jsonError(404, 'not_found');
      return handleApi(request, res);
    }
    if (route === 'preview') return handlePreview(request, url, res);
    if (route === 'public') return handlePublic(request, url, res);
    return notFound(false);
  }
  return {
    async fetch(request, envArg) {
      const env = envArg && typeof envArg === 'object' ? envArg : (options.env || {});
      const started = Date.now();
      let route = 'unknown', status = 500;
      try {
        try { route = classify(new URL(request.url).pathname); } catch { route = 'unknown'; }
        const res = resources(env);
        const response = await dispatch(request, res);
        status = response.status;
        return response;
      } catch {
        status = 500;
        return route === 'preview'
          ? safeHtml(500, 'خطای موقت سرور', { ...PREVIEW_EXTRA, 'cache-control': 'private, no-store' })
          : safeHtml(500, 'خطای موقت سرور');
      } finally {
        try { logger({ event: 'request', route, method: String(request.method || '').slice(0, 10), status, ms: Date.now() - started }); } catch {}
      }
    },
  };
}

let defaultWorker = null;
export default {
  fetch(request, env, ctx) {
    if (!defaultWorker) defaultWorker = createWorker({});
    return defaultWorker.fetch(request, env, ctx);
  },
};
