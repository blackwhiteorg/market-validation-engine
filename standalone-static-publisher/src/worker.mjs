// ChatGPT Static Publisher — Cloudflare Worker (Worker + Supabase Storage)
//
// Separation model:
// - Panel/API routes live on the panel origin (env.CONTENT_ORIGIN does NOT match).
// - Published HTML is served ONLY on the separate content origin (env.CONTENT_ORIGIN).
//   The content origin has no session, no cookie, no admin API and sets CSP sandbox
//   without allow-same-origin, so uploaded HTML runs in an opaque origin.
// - Files live in one independent private Supabase Storage bucket. The service key
//   is server-side only (Worker secret) and never reaches the browser.

import { createSupabaseStorage } from './supabase-storage.mjs';

export const LIMITS = {
  MAX_HTML_BYTES: 512 * 1024,
  MAX_BODY_BYTES: 512 * 1024 + 16 * 1024,
  BODY_TIMEOUT_MS: 15_000,
  TURNSTILE_TIMEOUT_MS: 5_000,
  RATE_LIMIT_MAX: 10,
  RATE_LIMIT_WINDOW_MS: 10 * 60 * 1000,
};

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const SLUG_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const SLUG_LENGTH = 12;

const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function isValidSlug(value) {
  return typeof value === 'string' && SLUG_RE.test(value);
}

function siteKey(slug) {
  return `sites/${slug}.html`;
}

function metaKey(slug) {
  return `meta/${slug}.json`;
}

function getStorage(env, fetchImpl) {
  // env.SITES is only an injection point for local tests (mock storage adapter).
  if (env && env.SITES) return env.SITES;
  return createSupabaseStorage({ env, fetchImpl });
}

export function generateSlug(cryptoImpl = crypto) {
  const bytes = new Uint8Array(SLUG_LENGTH);
  cryptoImpl.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += SLUG_ALPHABET[b % SLUG_ALPHABET.length];
  return out;
}

export function generateEditToken(cryptoImpl = crypto, length = 32) {
  const bytes = new Uint8Array(length);
  cryptoImpl.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function sha256Hex(value, cryptoImpl = crypto) {
  const subtle = cryptoImpl && cryptoImpl.subtle ? cryptoImpl.subtle : crypto.subtle;
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(String(value)));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function json(status, body, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

function panelHeaders() {
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'X-Frame-Options': 'DENY',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Content-Security-Policy':
      "default-src 'none'; " +
      "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; " +
      "style-src 'unsafe-inline'; " +
      "img-src 'self' data:; " +
      "connect-src 'self'; " +
      'frame-src https://challenges.cloudflare.com; ' +
      "base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
}

export function contentHeaders(etag) {
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'public, max-age=300',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    // Opaque origin sandbox: uploaded HTML/JS cannot read cookies, storage,
    // or any privileged state of another origin.
    'Content-Security-Policy':
      'sandbox allow-scripts allow-forms allow-popups allow-modals allow-downloads; ' +
      "default-src data: blob: https:; " +
      "img-src data: blob: https:; " +
      "style-src 'unsafe-inline' data: blob: https:; " +
      "script-src 'unsafe-inline' data: blob: https:; " +
      "font-src data: blob: https:; " +
      "media-src data: blob: https:; " +
      'connect-src https:; ' +
      'frame-src https:; ' +
      "base-uri 'none'; frame-ancestors 'none'",
  };
  if (etag) headers.ETag = etag;
  return headers;
}

export function createRateLimiter({
  max = LIMITS.RATE_LIMIT_MAX,
  windowMs = LIMITS.RATE_LIMIT_WINDOW_MS,
  now = () => Date.now(),
} = {}) {
  const hits = new Map();
  return function allow(key) {
    const t = now();
    const cutoff = t - windowMs;
    const list = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (list.length >= max) {
      hits.set(key, list);
      return false;
    }
    list.push(t);
    hits.set(key, list);
    if (hits.size > 10_000) {
      for (const [k, v] of hits) {
        if (!v.length || v[v.length - 1] <= cutoff) hits.delete(k);
      }
    }
    return true;
  };
}

function constantTimeEqual(a, b) {
  const ea = new TextEncoder().encode(String(a));
  const eb = new TextEncoder().encode(String(b));
  let diff = ea.length ^ eb.length;
  const len = Math.max(ea.length, eb.length);
  for (let i = 0; i < len; i++) {
    diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  }
  return diff === 0;
}

function readLimitedBody(request, maxBytes, timeoutMs) {
  return new Promise((resolve, reject) => {
    const reader = request.body ? request.body.getReader() : null;
    if (!reader) {
      resolve(new Uint8Array(0));
      return;
    }
    const chunks = [];
    let total = 0;
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      fn(value);
    };
    const timer = setTimeout(() => {
      try {
        reader.cancel();
      } catch {}
      finish(reject, Object.assign(new Error('body_timeout'), { code: 'timeout' }));
    }, timeoutMs);
    (async () => {
      try {
        while (true) {
          const { value, done: streamDone } = await reader.read();
          if (streamDone) break;
          total += value.byteLength;
          if (total > maxBytes) {
            try {
              await reader.cancel();
            } catch {}
            finish(
              reject,
              Object.assign(new Error('body_too_large'), { code: 'too_large' }),
            );
            return;
          }
          chunks.push(value);
        }
        const out = new Uint8Array(total);
        let offset = 0;
        for (const c of chunks) {
          out.set(c, offset);
          offset += c.byteLength;
        }
        finish(resolve, out);
      } catch (err) {
        finish(reject, err);
      }
    })();
  });
}

export async function verifyTurnstile({
  secret,
  token,
  remoteIp,
  fetchImpl = fetch,
}) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 2048) {
    return false;
  }
  const form = new URLSearchParams();
  form.set('secret', secret);
  form.set('response', token);
  if (remoteIp) form.set('remoteip', remoteIp);
  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    LIMITS.TURNSTILE_TIMEOUT_MS,
  );
  try {
    const res = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      body: form,
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      signal: controller.signal,
    });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data && data.success === true);
  } catch {
    // Fail closed on network error or timeout.
    return false;
  } finally {
    clearTimeout(timer);
  }
}

function validateHtml(html) {
  if (typeof html !== 'string') return { ok: false, code: 'invalid_html' };
  if (html.length === 0) return { ok: false, code: 'empty_html' };
  const bytes = new TextEncoder().encode(html);
  if (bytes.byteLength > LIMITS.MAX_HTML_BYTES) {
    return { ok: false, code: 'html_too_large' };
  }
  if (html.includes('\u0000')) return { ok: false, code: 'invalid_html' };
  if (/^\s*PK\u0003\u0004/.test(html)) {
    return { ok: false, code: 'unsupported_format' };
  }
  if (!/<html[\s>]/i.test(html)) {
    // Require one complete HTML document, not a fragment or another file type.
    return { ok: false, code: 'invalid_html' };
  }
  return { ok: true, bytes };
}

// Reads a publish/update request body (JSON or raw text/html) with size limits.
async function parseHtmlBody(request) {
  const contentType = (request.headers.get('Content-Type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const isJson = contentType === 'application/json';
  const isHtml = contentType === 'text/html';
  if (!isJson && !isHtml) {
    return { error: json(415, { ok: false, error: 'unsupported_media_type' }) };
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > LIMITS.MAX_BODY_BYTES) {
    return { error: json(413, { ok: false, error: 'request_too_large' }) };
  }

  let rawBody;
  try {
    rawBody = await readLimitedBody(
      request,
      LIMITS.MAX_BODY_BYTES,
      LIMITS.BODY_TIMEOUT_MS,
    );
  } catch (err) {
    if (err && err.code === 'too_large') {
      return { error: json(413, { ok: false, error: 'request_too_large' }) };
    }
    if (err && err.code === 'timeout') {
      return { error: json(408, { ok: false, error: 'request_timeout' }) };
    }
    return { error: json(400, { ok: false, error: 'bad_request' }) };
  }

  let html;
  let requestedSlug;
  let turnstileToken = request.headers.get('X-Turnstile-Token') || '';

  if (isJson) {
    let payload;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      return { error: json(400, { ok: false, error: 'invalid_json' }) };
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return { error: json(400, { ok: false, error: 'invalid_json' }) };
    }
    html = payload.html;
    requestedSlug = payload.slug;
    if (typeof payload.turnstileToken === 'string') {
      turnstileToken = payload.turnstileToken;
    }
  } else {
    html = new TextDecoder().decode(rawBody);
  }

  return { html, requestedSlug, turnstileToken };
}

async function loadMeta(storage, slug) {
  const object = await storage.get(metaKey(slug));
  if (!object || !object.bytes) return null;
  try {
    const parsed = JSON.parse(new TextDecoder().decode(object.bytes));
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      typeof parsed.editTokenHash === 'string'
    ) {
      return parsed;
    }
  } catch {}
  return null;
}

export function createHandler({
  fetchImpl = fetch,
  cryptoImpl = crypto,
  now = () => Date.now(),
  rateLimiter = createRateLimiter({ now }),
} = {}) {
  // Keys currently being written by this isolate; guards concurrent requests
  // with the same slug between the head check and the put.
  const inflight = new Set();
  return async function handle(request, env) {
    const url = new URL(request.url);
    const contentOrigin = (env.CONTENT_ORIGIN || '').replace(/\/+$/, '');
    let contentHost = null;
    if (contentOrigin) {
      try {
        contentHost = new URL(contentOrigin).host;
      } catch {
        contentHost = null;
      }
    }
    const onContentOrigin = contentHost !== null && url.host === contentHost;

    if (onContentOrigin) return handleContent(request, env, url, { fetchImpl });
    return handlePanel(request, env, url, {
      fetchImpl,
      cryptoImpl,
      now,
      rateLimiter,
      inflight,
      contentOrigin,
    });
  };
}

async function handleContent(request, env, url, { fetchImpl }) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method Not Allowed', {
      status: 405,
      headers: { ...contentHeaders(), Allow: 'GET, HEAD' },
    });
  }
  const slug = url.pathname.replace(/^\/+/, '').replace(/\/+$/, '');
  if (!isValidSlug(slug)) {
    return new Response('Not Found', {
      status: 404,
      headers: contentHeaders(),
    });
  }
  let storage;
  let object = null;
  try {
    storage = getStorage(env, fetchImpl);
    object = await storage.get(siteKey(slug));
  } catch {
    return new Response('Not Found', {
      status: 404,
      headers: contentHeaders(),
    });
  }
  if (!object) {
    return new Response('Not Found', {
      status: 404,
      headers: contentHeaders(),
    });
  }
  const headers = contentHeaders(object.etag);
  if (request.method === 'HEAD') {
    const size = object.size ?? object.bytes?.byteLength;
    if (size !== undefined) headers['Content-Length'] = String(size);
    return new Response(null, { status: 200, headers });
  }
  return new Response(object.bytes, { status: 200, headers });
}

async function handlePanel(request, env, url, deps) {
  const { fetchImpl, cryptoImpl, now, rateLimiter, inflight, contentOrigin } = deps;
  const path = url.pathname;

  if (request.method === 'GET' && (path === '/' || path === '/index.html')) {
    const { PANEL_HTML } = await import('./panel.mjs');
    return new Response(PANEL_HTML, { status: 200, headers: panelHeaders() });
  }

  if (request.method === 'GET' && path === '/api/config') {
    return json(200, {
      turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
      maxHtmlBytes: LIMITS.MAX_HTML_BYTES,
      contentOrigin: contentOrigin || null,
    });
  }

  if (path === '/api/publish') {
    if (request.method !== 'POST') {
      return json(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST' });
    }
    // Deliberately no CORS headers: only the panel page itself can call this API.
    return handlePublish(request, env, {
      fetchImpl,
      cryptoImpl,
      now,
      rateLimiter,
      inflight,
      contentOrigin,
    });
  }

  if (path.startsWith('/api/sites/')) {
    const slug = path.slice('/api/sites/'.length).replace(/\/+$/, '');
    if (!isValidSlug(slug)) {
      return json(404, { ok: false, error: 'not_found' });
    }
    if (request.method !== 'PUT' && request.method !== 'DELETE') {
      return json(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'PUT, DELETE' });
    }
    return handleSiteMutation(request, env, { fetchImpl, cryptoImpl, now, rateLimiter, contentOrigin, slug });
  }

  return json(404, { ok: false, error: 'not_found' });
}

async function handlePublish(request, env, deps) {
  const { fetchImpl, cryptoImpl, now, rateLimiter, inflight, contentOrigin } = deps;

  if (!contentOrigin || !/^https?:\/\//.test(contentOrigin)) {
    return json(503, { ok: false, error: 'content_origin_not_configured' });
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!rateLimiter(ip)) {
    return json(
      429,
      { ok: false, error: 'rate_limited' },
      { 'Retry-After': String(Math.ceil(LIMITS.RATE_LIMIT_WINDOW_MS / 1000)) },
    );
  }

  const turnstileSecret = env.TURNSTILE_SECRET;
  const publishToken = env.PUBLISH_TOKEN;
  if (!turnstileSecret && !publishToken) {
    // Fail closed: never ship an unrestricted anonymous write endpoint.
    return json(503, { ok: false, error: 'publishing_disabled' });
  }

  let storage;
  try {
    storage = getStorage(env, fetchImpl);
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }

  const contentType = (request.headers.get('Content-Type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const isJson = contentType === 'application/json';
  const isHtml = contentType === 'text/html';
  if (!isJson && !isHtml) {
    return json(415, { ok: false, error: 'unsupported_media_type' });
  }

  // Token auth can be checked before reading the body.
  let headerAuthed = false;
  if (!turnstileSecret && publishToken) {
    const supplied = request.headers.get('X-Publish-Token') || '';
    if (!constantTimeEqual(supplied, publishToken)) {
      return json(401, { ok: false, error: 'unauthorized' });
    }
    headerAuthed = true;
  }

  const parsed = await parseHtmlBody(request);
  if (parsed.error) return parsed.error;
  const { html, requestedSlug, turnstileToken } = parsed;

  if (!headerAuthed) {
    if (turnstileSecret) {
      const verified = await verifyTurnstile({
        secret: turnstileSecret,
        token: turnstileToken,
        remoteIp: ip,
        fetchImpl,
      });
      if (!verified) {
        return json(403, { ok: false, error: 'turnstile_failed' });
      }
    } else {
      const supplied = request.headers.get('X-Publish-Token') || '';
      if (!constantTimeEqual(supplied, publishToken)) {
        return json(401, { ok: false, error: 'unauthorized' });
      }
    }
  }

  let customSlug;
  if (requestedSlug !== undefined && requestedSlug !== null && requestedSlug !== '') {
    if (!isValidSlug(requestedSlug)) {
      return json(400, { ok: false, error: 'invalid_slug' });
    }
    customSlug = requestedSlug;
  }

  const validation = validateHtml(html);
  if (!validation.ok) {
    const status = validation.code === 'html_too_large' ? 413 : 400;
    return json(status, { ok: false, error: validation.code });
  }

  // Never overwrite an existing published site. Supabase Storage is called with
  // x-upsert:false, so a concurrent write from another isolate also fails.
  let slug = customSlug || generateSlug(cryptoImpl);
  let key = siteKey(slug);
  let reserved = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (!inflight.has(key)) {
      inflight.add(key);
      let existing;
      try {
        existing = await storage.head(key);
      } catch {
        inflight.delete(key);
        return json(503, { ok: false, error: 'storage_unavailable' });
      }
      if (!existing) {
        reserved = true;
        break;
      }
      inflight.delete(key);
      if (customSlug) {
        return json(409, { ok: false, error: 'slug_taken' });
      }
      slug = generateSlug(cryptoImpl);
      key = siteKey(slug);
      continue;
    }
    if (customSlug) {
      return json(409, { ok: false, error: 'slug_taken' });
    }
    slug = generateSlug(cryptoImpl);
    key = siteKey(slug);
  }
  if (!reserved) {
    return json(503, { ok: false, error: 'slug_generation_failed' });
  }

  try {
    let put;
    try {
      put = await storage.put(key, validation.bytes, {
        upsert: false,
        contentType: 'text/html; charset=utf-8',
      });
    } catch {
      return json(503, { ok: false, error: 'storage_unavailable' });
    }
    if (put && put.conflict) {
      return json(409, { ok: false, error: 'slug_taken' });
    }
  } finally {
    inflight.delete(key);
  }

  const editToken = generateEditToken(cryptoImpl);
  const editTokenHash = await sha256Hex(editToken, cryptoImpl);
  const timestamp = new Date(now()).toISOString();
  const meta = {
    slug,
    version: 1,
    publishedAt: timestamp,
    updatedAt: timestamp,
    editTokenHash,
  };
  try {
    await storage.put(metaKey(slug), new TextEncoder().encode(JSON.stringify(meta)), {
      upsert: true,
      contentType: 'application/json',
    });
  } catch {
    // Do not leave a published site without an edit token record.
    try {
      await storage.delete(key);
    } catch {}
    return json(503, { ok: false, error: 'storage_unavailable' });
  }

  return json(201, {
    ok: true,
    slug,
    url: `${contentOrigin}/${slug}`,
    editToken,
  });
}

async function handleSiteMutation(request, env, deps) {
  const { fetchImpl, cryptoImpl, now, rateLimiter, contentOrigin, slug } = deps;

  if (!contentOrigin || !/^https?:\/\//.test(contentOrigin)) {
    return json(503, { ok: false, error: 'content_origin_not_configured' });
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  if (!rateLimiter(`edit:${ip}`)) {
    return json(
      429,
      { ok: false, error: 'rate_limited' },
      { 'Retry-After': String(Math.ceil(LIMITS.RATE_LIMIT_WINDOW_MS / 1000)) },
    );
  }

  let storage;
  try {
    storage = getStorage(env, fetchImpl);
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }

  const suppliedToken = request.headers.get('X-Edit-Token') || '';
  if (!suppliedToken || suppliedToken.length > 256) {
    return json(403, { ok: false, error: 'invalid_edit_token' });
  }

  let meta;
  try {
    meta = await loadMeta(storage, slug);
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }
  if (!meta) {
    return json(404, { ok: false, error: 'not_found' });
  }
  const suppliedHash = await sha256Hex(suppliedToken, cryptoImpl);
  if (!constantTimeEqual(suppliedHash, meta.editTokenHash)) {
    return json(403, { ok: false, error: 'invalid_edit_token' });
  }

  if (request.method === 'DELETE') {
    try {
      await storage.delete(siteKey(slug));
      await storage.delete(metaKey(slug));
    } catch {
      return json(503, { ok: false, error: 'storage_unavailable' });
    }
    return json(200, { ok: true, slug, deleted: true });
  }

  // PUT: replace the HTML for this site (same secret edit token, version +1).
  const parsed = await parseHtmlBody(request);
  if (parsed.error) return parsed.error;
  const validation = validateHtml(parsed.html);
  if (!validation.ok) {
    const status = validation.code === 'html_too_large' ? 413 : 400;
    return json(status, { ok: false, error: validation.code });
  }

  try {
    await storage.put(siteKey(slug), validation.bytes, {
      upsert: true,
      contentType: 'text/html; charset=utf-8',
    });
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }

  const version = (Number.isFinite(Number(meta.version)) ? Number(meta.version) : 1) + 1;
  const updatedMeta = { ...meta, version, updatedAt: new Date(now()).toISOString() };
  try {
    await storage.put(
      metaKey(slug),
      new TextEncoder().encode(JSON.stringify(updatedMeta)),
      { upsert: true, contentType: 'application/json' },
    );
  } catch {
    return json(503, { ok: false, error: 'storage_unavailable' });
  }

  return json(200, {
    ok: true,
    slug,
    url: `${contentOrigin}/${slug}`,
    version,
  });
}

export default {
  async fetch(request, env, ctx) {
    return createHandler()(request, env, ctx);
  },
};
