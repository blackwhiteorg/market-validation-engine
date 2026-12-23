// ChatGPT Static Publisher — Cloudflare Worker + private Supabase Storage bucket
//
// Storage model:
// - Published HTML is stored in a dedicated private Supabase Storage bucket
//   (default: chatgpt-static-publisher-sites) using the Storage REST API.
// - The service-role key stays in Worker secrets only; it is never returned to
//   clients, embedded in HTML, or logged.
// - Bucket objects are read/written only through the Worker.
//
// Separation model:
// - Panel/API routes live on the panel origin (env.CONTENT_ORIGIN does NOT match).
// - Published HTML is served ONLY on the separate content origin (env.CONTENT_ORIGIN).
//   The content origin has no session, no cookie, no admin API and sets CSP sandbox
//   without allow-same-origin, so uploaded HTML runs in an opaque origin.

export const LIMITS = {
  MAX_HTML_BYTES: 512 * 1024,
  MAX_BODY_BYTES: 512 * 1024 + 16 * 1024,
  BODY_TIMEOUT_MS: 15_000,
  TURNSTILE_TIMEOUT_MS: 5_000,
  STORAGE_TIMEOUT_MS: 10_000,
  RATE_LIMIT_MAX: 10,
  RATE_LIMIT_WINDOW_MS: 10 * 60 * 1000,
};

export const GET_PUBLISH_LIMITS = Object.freeze({
  MAX_CHUNK_CHARS: 1000,
  MAX_CHUNKS: 600,
  NEW_MAX: 10,
  CHUNK_MAX: 600,
  FINISH_MAX: 10,
  WINDOW_MS: 10 * 60 * 1000,
});

export const DEFAULT_STORAGE_BUCKET = 'chatgpt-static-publisher-sites';
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export function getStorageConfig(env) {
  const rawUrl = typeof env?.SUPABASE_URL === 'string' ? env.SUPABASE_URL.trim() : '';
  const url = rawUrl.replace(/\/+$/, '');
  const key =
    typeof env?.SUPABASE_SERVICE_ROLE_KEY === 'string'
      ? env.SUPABASE_SERVICE_ROLE_KEY.trim()
      : '';
  const bucket =
    (typeof env?.SUPABASE_BUCKET === 'string' && env.SUPABASE_BUCKET.trim()) ||
    DEFAULT_STORAGE_BUCKET;
  if (!url || !key || !/^https:\/\//i.test(url) || !BUCKET_RE.test(bucket)) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || !parsed.hostname) return null;
  } catch {
    return null;
  }
  return { url, key, bucket };
}

function storageHeaders(config, extra = {}) {
  return {
    apikey: config.key,
    Authorization: `Bearer ${config.key}`,
    Accept: 'application/json',
    ...extra,
  };
}

function storageObjectPath(config, objectKey) {
  return `${config.url}/storage/v1/object/${config.bucket}/${objectKey}`;
}

function storageAuthenticatedPath(config, objectKey) {
  return `${config.url}/storage/v1/object/authenticated/${config.bucket}/${objectKey}`;
}

async function storageFetch(fetchImpl, url, init, timeoutMs = LIMITS.STORAGE_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function storageHead(fetchImpl, config, objectKey) {
  const res = await storageFetch(
    fetchImpl,
    `${storageAuthenticatedPath(config, objectKey)}`,
    { method: 'HEAD', headers: storageHeaders(config) },
  );
  if (res.status === 200) {
    const length = Number(res.headers.get('content-length'));
    return {
      exists: true,
      size: Number.isFinite(length) && length >= 0 ? length : undefined,
      etag: res.headers.get('etag') || undefined,
    };
  }
  // Supabase returns HTTP 400 for a missing object on the authenticated path
  // (and HTTP 404 in some versions); treat both as "not found".
  if (res.status === 400 || res.status === 404) return { exists: false };
  throw new Error(`storage_head_${res.status}`);
}

async function storageGet(fetchImpl, config, objectKey) {
  const res = await storageFetch(
    fetchImpl,
    `${storageAuthenticatedPath(config, objectKey)}`,
    { method: 'GET', headers: storageHeaders(config) },
  );
  if (res.status === 400 || res.status === 404) {
    try {
      await res.body?.cancel();
    } catch {}
    return null;
  }
  if (!res.ok) {
    try {
      await res.body?.cancel();
    } catch {}
    throw new Error(`storage_get_${res.status}`);
  }
  const length = Number(res.headers.get('content-length'));
  return {
    body: res.body,
    size: Number.isFinite(length) && length >= 0 ? length : undefined,
    etag: res.headers.get('etag') || undefined,
  };
}

function isDuplicateUpload(res, data) {
  if (res.status === 409) return true;
  if (res.status !== 400 && res.status !== 422) return false;
  if (!data || typeof data !== 'object') return false;
  if (String(data.statusCode) === '409') return true;
  if (data.error === 'Duplicate' || data.errorCode === 'Duplicate') return true;
  if (typeof data.message === 'string' && /already exists|duplicate/i.test(data.message)) {
    return true;
  }
  return false;
}

async function storagePut(fetchImpl, config, objectKey, bytes, cacheControl) {
  const res = await storageFetch(fetchImpl, storageObjectPath(config, objectKey), {
    method: 'POST',
    headers: storageHeaders(config, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': cacheControl,
      // Never replace an existing object; collisions are enforced server-side.
      'x-upsert': 'false',
    }),
    body: bytes,
  });
  if (res.ok) return { ok: true, duplicate: false };
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (isDuplicateUpload(res, data)) return { ok: false, duplicate: true };
  throw new Error(`storage_put_${res.status}`);
}

async function storagePutRaw(fetchImpl, config, objectKey, bytes) {
  const res = await storageFetch(fetchImpl, storageObjectPath(config, objectKey), {
    method: 'POST',
    headers: storageHeaders(config, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'x-upsert': 'false',
    }),
    body: bytes,
  });
  if (res.ok) return { ok: true, duplicate: false };
  let data = null;
  try { data = await res.json(); } catch {}
  if (isDuplicateUpload(res, data)) return { ok: false, duplicate: true };
  throw new Error(`storage_put_raw_${res.status}`);
}

async function storageRemove(fetchImpl, config, paths) {
  if (!paths.length) return true;
  const res = await storageFetch(
    fetchImpl,
    `${config.url}/storage/v1/object/${config.bucket}`,
    {
      method: 'DELETE',
      headers: storageHeaders(config, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ prefixes: paths }),
    },
  );
  return res.ok;
}

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;
const SLUG_ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';
const SLUG_LENGTH = 12;

const TURNSTILE_VERIFY_URL =
  'https://challenges.cloudflare.com/turnstile/v0/siteverify';

export function isValidSlug(value) {
  return typeof value === 'string' && SLUG_RE.test(value);
}

export function generateSlug(cryptoImpl = crypto) {
  const bytes = new Uint8Array(SLUG_LENGTH);
  cryptoImpl.getRandomValues(bytes);
  let out = '';
  for (const b of bytes) out += SLUG_ALPHABET[b % SLUG_ALPHABET.length];
  return out;
}

function generateGetUploadId(cryptoImpl = crypto) {
  const bytes = new Uint8Array(16);
  cryptoImpl.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function getPublishJson(status, body, extraHeaders = {}) {
  return json(status, body, {
    'Cache-Control': 'no-store, private, max-age=0',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
    'Referrer-Policy': 'no-referrer',
    ...extraHeaders,
  });
}

function parseGetUpload(url) {
  const id = url.searchParams.get('id') || '';
  const total = Number(url.searchParams.get('n'));
  if (!/^[a-f0-9]{32}$/.test(id)) return { ok: false, error: 'invalid_upload_id' };
  if (!Number.isSafeInteger(total) || total < 1 || total > GET_PUBLISH_LIMITS.MAX_CHUNKS) {
    return { ok: false, error: 'invalid_chunk_count' };
  }
  return { ok: true, id, total };
}

async function handleGetPublish(request, env, url, deps) {
  const {
    storageFetchImpl, cryptoImpl, getNewLimiter, getChunkLimiter,
    getFinishLimiter, contentOrigin,
  } = deps;
  const storage = getStorageConfig(env);
  if (!storage) return getPublishJson(503, { ok: false, error: 'storage_not_configured' });
  if (!contentOrigin || !/^https:\/\//i.test(contentOrigin)) {
    return getPublishJson(503, { ok: false, error: 'content_origin_not_configured' });
  }
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

  if (url.pathname === '/api/get-publish/new') {
    if (!getNewLimiter(ip)) {
      return getPublishJson(429, { ok: false, error: 'rate_limited' }, {
        'Retry-After': String(Math.ceil(GET_PUBLISH_LIMITS.WINDOW_MS / 1000)),
      });
    }
    return getPublishJson(200, {
      ok: true,
      id: generateGetUploadId(cryptoImpl),
      chunkMaxChars: GET_PUBLISH_LIMITS.MAX_CHUNK_CHARS,
      maxChunks: GET_PUBLISH_LIMITS.MAX_CHUNKS,
      encoding: 'UTF-8; URL-encode each text chunk in query parameter d',
      endpoints: {
        chunk: '/api/get-publish/chunk?id={id}&i={index}&n={total}&d={encoded_chunk}',
        finish: '/api/get-publish/finish?id={id}&n={total}',
      },
    });
  }

  if (url.pathname === '/api/get-publish/chunk') {
    if (!getChunkLimiter(ip)) {
      return getPublishJson(429, { ok: false, error: 'rate_limited' }, {
        'Retry-After': String(Math.ceil(GET_PUBLISH_LIMITS.WINDOW_MS / 1000)),
      });
    }
    const parsed = parseGetUpload(url);
    if (!parsed.ok) return getPublishJson(400, { ok: false, error: parsed.error });
    const index = Number(url.searchParams.get('i'));
    const chunk = url.searchParams.get('d');
    if (!Number.isSafeInteger(index) || index < 0 || index >= parsed.total) {
      return getPublishJson(400, { ok: false, error: 'invalid_chunk_index' });
    }
    if (typeof chunk !== 'string' || chunk.length === 0 ||
        Array.from(chunk).length > GET_PUBLISH_LIMITS.MAX_CHUNK_CHARS ||
        chunk.includes('\u0000')) {
      return getPublishJson(400, { ok: false, error: 'invalid_chunk_data' });
    }
    const bytes = new TextEncoder().encode(chunk);
    if (bytes.byteLength > GET_PUBLISH_LIMITS.MAX_CHUNK_CHARS * 4) {
      return getPublishJson(413, { ok: false, error: 'chunk_too_large' });
    }
    const objectKey = `staging/${parsed.id}/${String(index).padStart(4, '0')}.part`;
    try {
      const put = await storagePutRaw(storageFetchImpl, storage, objectKey, bytes);
      if (put.duplicate) {
        const existing = await storageGet(storageFetchImpl, storage, objectKey);
        if (!existing) return getPublishJson(503, { ok: false, error: 'storage_unavailable' });
        const oldBytes = new Uint8Array(await new Response(existing.body).arrayBuffer());
        const identical = oldBytes.byteLength === bytes.byteLength &&
          oldBytes.every((value, offset) => value === bytes[offset]);
        if (!identical) return getPublishJson(409, { ok: false, error: 'chunk_conflict', index });
        return getPublishJson(200, { ok: true, index, duplicate: true });
      }
      return getPublishJson(200, { ok: true, index, duplicate: false });
    } catch {
      return getPublishJson(503, { ok: false, error: 'storage_unavailable' });
    }
  }

  if (url.pathname === '/api/get-publish/finish') {
    if (!getFinishLimiter(ip)) {
      return getPublishJson(429, { ok: false, error: 'rate_limited' }, {
        'Retry-After': String(Math.ceil(GET_PUBLISH_LIMITS.WINDOW_MS / 1000)),
      });
    }
    const parsed = parseGetUpload(url);
    if (!parsed.ok) return getPublishJson(400, { ok: false, error: parsed.error });
    const slug = parsed.id;
    const finalKey = `sites/${slug}.html`;
    try {
      const alreadyPublished = await storageHead(storageFetchImpl, storage, finalKey);
      if (alreadyPublished.exists) {
        return getPublishJson(200, {
          ok: true, slug, url: `${contentOrigin}/${slug}`, alreadyPublished: true,
        });
      }
    } catch {
      return getPublishJson(503, { ok: false, error: 'storage_unavailable' });
    }

    const chunks = [];
    const stagingPaths = [];
    let totalBytes = 0;
    for (let index = 0; index < parsed.total; index++) {
      const key = `staging/${parsed.id}/${String(index).padStart(4, '0')}.part`;
      let object;
      try { object = await storageGet(storageFetchImpl, storage, key); }
      catch { return getPublishJson(503, { ok: false, error: 'storage_unavailable' }); }
      if (!object) {
        return getPublishJson(409, { ok: false, error: 'missing_chunk', missingIndex: index });
      }
      const bytes = new Uint8Array(await new Response(object.body).arrayBuffer());
      if (!bytes.byteLength || bytes.byteLength > GET_PUBLISH_LIMITS.MAX_CHUNK_CHARS * 4) {
        return getPublishJson(400, { ok: false, error: 'invalid_stored_chunk', index });
      }
      totalBytes += bytes.byteLength;
      if (totalBytes > LIMITS.MAX_HTML_BYTES) {
        return getPublishJson(413, { ok: false, error: 'html_too_large' });
      }
      chunks.push(bytes);
      stagingPaths.push(key);
    }

    const joined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) { joined.set(chunk, offset); offset += chunk.byteLength; }
    let html;
    try { html = new TextDecoder('utf-8', { fatal: true }).decode(joined); }
    catch { return getPublishJson(400, { ok: false, error: 'invalid_utf8' }); }
    const validation = validateHtml(html);
    if (!validation.ok) {
      return getPublishJson(validation.code === 'html_too_large' ? 413 : 400, {
        ok: false, error: validation.code,
      });
    }

    try {
      const put = await storagePut(
        storageFetchImpl, storage, finalKey, validation.bytes, 'public, max-age=300',
      );
      if (put.duplicate) {
        const exists = await storageHead(storageFetchImpl, storage, finalKey);
        if (!exists.exists) return getPublishJson(503, { ok: false, error: 'storage_unavailable' });
      }
    } catch {
      return getPublishJson(503, { ok: false, error: 'storage_unavailable' });
    }
    try { await storageRemove(storageFetchImpl, storage, stagingPaths); } catch {}
    return getPublishJson(201, {
      ok: true, slug, url: `${contentOrigin}/${slug}`, bytes: totalBytes,
    });
  }
  return getPublishJson(404, { ok: false, error: 'not_found' });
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

export function createHandler({
  fetchImpl = fetch,
  storageFetchImpl = fetch,
  cryptoImpl = crypto,
  now = () => Date.now(),
  rateLimiter = createRateLimiter({ now }),
} = {}) {
  // Keys currently being written by this isolate; guards concurrent requests
  // with the same slug between the head check and the put.
  const inflight = new Set();
  const getNewLimiter = createRateLimiter({
    max: GET_PUBLISH_LIMITS.NEW_MAX, windowMs: GET_PUBLISH_LIMITS.WINDOW_MS, now,
  });
  const getChunkLimiter = createRateLimiter({
    max: GET_PUBLISH_LIMITS.CHUNK_MAX, windowMs: GET_PUBLISH_LIMITS.WINDOW_MS, now,
  });
  const getFinishLimiter = createRateLimiter({
    max: GET_PUBLISH_LIMITS.FINISH_MAX, windowMs: GET_PUBLISH_LIMITS.WINDOW_MS, now,
  });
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

    if (onContentOrigin) return handleContent(request, env, url, storageFetchImpl);
    return handlePanel(request, env, url, {
      fetchImpl,
      storageFetchImpl,
      cryptoImpl,
      now,
      rateLimiter,
      inflight,
      contentOrigin,
      getNewLimiter,
      getChunkLimiter,
      getFinishLimiter,
    });
  };
}

async function handleContent(request, env, url, fetchImpl) {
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
  const storage = getStorageConfig(env);
  if (!storage) {
    return new Response('Not Found', {
      status: 404,
      headers: contentHeaders(),
    });
  }
  const key = `sites/${slug}.html`;
  try {
    if (request.method === 'HEAD') {
      const obj = await storageHead(fetchImpl, storage, key);
      if (!obj.exists) {
        return new Response('Not Found', {
          status: 404,
          headers: contentHeaders(),
        });
      }
      const headers = contentHeaders(obj.etag);
      if (obj.size !== undefined) headers['Content-Length'] = String(obj.size);
      return new Response(null, { status: 200, headers });
    }
    const object = await storageGet(fetchImpl, storage, key);
    if (!object) {
      return new Response('Not Found', { status: 404, headers: contentHeaders() });
    }
    const headers = contentHeaders(object.etag);
    if (object.size !== undefined) headers['Content-Length'] = String(object.size);
    return new Response(object.body, { status: 200, headers });
  } catch {
    return new Response('Not Found', {
      status: 404,
      headers: contentHeaders(),
    });
  }
}

async function handlePanel(request, env, url, deps) {
  const {
    fetchImpl, storageFetchImpl, cryptoImpl, now, rateLimiter, inflight, contentOrigin,
    getNewLimiter, getChunkLimiter, getFinishLimiter,
  } = deps;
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

  if (path.startsWith('/api/get-publish/')) {
    if (request.method !== 'GET') {
      return getPublishJson(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'GET' });
    }
    if (env.GET_PUBLISH_ENABLED !== 'true') {
      return getPublishJson(404, { ok: false, error: 'not_found' });
    }
    return handleGetPublish(request, env, url, {
      storageFetchImpl, cryptoImpl, getNewLimiter, getChunkLimiter, getFinishLimiter, contentOrigin,
    });
  }

  if (path === '/api/publish') {
    if (request.method !== 'POST') {
      return json(405, { ok: false, error: 'method_not_allowed' }, { Allow: 'POST' });
    }
    // Deliberately no CORS headers: only the panel page itself can call this API.
    return handlePublish(request, env, {
      fetchImpl,
      storageFetchImpl,
      cryptoImpl,
      now,
      rateLimiter,
      inflight,
      contentOrigin,
    });
  }

  return json(404, { ok: false, error: 'not_found' });
}

async function handlePublish(request, env, deps) {
  const { fetchImpl, storageFetchImpl, cryptoImpl, now, rateLimiter, inflight, contentOrigin } =
    deps;

  if (!contentOrigin || !/^https?:\/\//.test(contentOrigin)) {
    return json(503, { ok: false, error: 'content_origin_not_configured' });
  }

  const storage = getStorageConfig(env);
  if (!storage) {
    return json(503, { ok: false, error: 'storage_not_configured' });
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

  const contentType = (request.headers.get('Content-Type') || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const isJson = contentType === 'application/json';
  const isHtml = contentType === 'text/html';
  if (!isJson && !isHtml) {
    return json(415, { ok: false, error: 'unsupported_media_type' });
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > LIMITS.MAX_BODY_BYTES) {
    return json(413, { ok: false, error: 'request_too_large' });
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

  let rawBody;
  try {
    rawBody = await readLimitedBody(
      request,
      LIMITS.MAX_BODY_BYTES,
      LIMITS.BODY_TIMEOUT_MS,
    );
  } catch (err) {
    if (err && err.code === 'too_large') {
      return json(413, { ok: false, error: 'request_too_large' });
    }
    if (err && err.code === 'timeout') {
      return json(408, { ok: false, error: 'request_timeout' });
    }
    return json(400, { ok: false, error: 'bad_request' });
  }

  let html;
  let requestedSlug;
  let turnstileToken = request.headers.get('X-Turnstile-Token') || '';

  if (isJson) {
    let payload;
    try {
      payload = JSON.parse(new TextDecoder().decode(rawBody));
    } catch {
      return json(400, { ok: false, error: 'invalid_json' });
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return json(400, { ok: false, error: 'invalid_json' });
    }
    html = payload.html;
    requestedSlug = payload.slug;
    if (typeof payload.turnstileToken === 'string') {
      turnstileToken = payload.turnstileToken;
    }
  } else {
    html = new TextDecoder().decode(rawBody);
  }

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

  if (requestedSlug !== undefined && requestedSlug !== null && requestedSlug !== '') {
    if (!isValidSlug(requestedSlug)) {
      return json(400, { ok: false, error: 'invalid_slug' });
    }
  } else {
    requestedSlug = undefined;
  }

  const validation = validateHtml(html);
  if (!validation.ok) {
    const status = validation.code === 'html_too_large' ? 413 : 400;
    return json(status, { ok: false, error: validation.code });
  }

  // Never overwrite an existing published site. The isolate-level reservation
  // avoids duplicate work; Supabase Storage enforces the real no-overwrite rule
  // atomically because uploads are sent with x-upsert: false.
  const maxAttempts = requestedSlug ? 1 : 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const slug = requestedSlug || generateSlug(cryptoImpl);
    const key = `sites/${slug}.html`;
    if (inflight.has(key)) {
      if (requestedSlug) {
        return json(409, { ok: false, error: 'slug_taken' });
      }
      continue;
    }
    inflight.add(key);
    try {
      let existing;
      try {
        existing = await storageHead(storageFetchImpl, storage, key);
      } catch {
        return json(503, { ok: false, error: 'storage_unavailable' });
      }
      if (existing.exists) {
        if (requestedSlug) {
          return json(409, { ok: false, error: 'slug_taken' });
        }
        continue;
      }

      let put;
      try {
        put = await storagePut(
          storageFetchImpl,
          storage,
          key,
          validation.bytes,
          'public, max-age=300',
        );
      } catch {
        return json(503, { ok: false, error: 'storage_unavailable' });
      }
      if (put.duplicate) {
        if (requestedSlug) {
          return json(409, { ok: false, error: 'slug_taken' });
        }
        continue;
      }

      return json(201, {
        ok: true,
        slug,
        url: `${contentOrigin}/${slug}`,
      });
    } finally {
      inflight.delete(key);
    }
  }
  return json(503, { ok: false, error: 'slug_generation_failed' });
}

export default {
  async fetch(request, env, ctx) {
    return createHandler()(request, env, ctx);
  },
};
