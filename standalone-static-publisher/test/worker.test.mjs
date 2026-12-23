import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHandler,
  createRateLimiter,
  contentHeaders,
  generateSlug,
  isValidSlug,
  LIMITS,
  GET_PUBLISH_LIMITS,
} from '../src/worker.mjs';

const PANEL = 'https://panel.example';
const CONTENT = 'https://content.example';
const TOKEN = 'test-publish-token';

const SUPABASE_URL = 'https://project-ref.supabase.co';
const SERVICE_KEY = 'test-service-role-key-not-real';
const BUCKET = 'chatgpt-static-publisher-sites';

class MockSupabaseStorage {
  constructor() {
    this.url = SUPABASE_URL;
    this.key = SERVICE_KEY;
    this.bucket = BUCKET;
    this.objects = new Map();
    this.requests = [];
    this.seq = 0;
    this.putDelayMs = 0;
    this.fail = { head: false, get: false, put: false };
    this.fetch = this.fetch.bind(this);
  }
  authOk(init) {
    const h = new Headers(init.headers || {});
    return h.get('apikey') === this.key && h.get('authorization') === `Bearer ${this.key}`;
  }
  async fetch(input, init = {}) {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    this.requests.push({ url, method, headers: new Headers(init.headers || {}) });
    const prefix = `${this.url}/storage/v1/object/`;
    if (!url.startsWith(prefix)) {
      return Response.json({ message: 'unexpected fetch' }, { status: 500 });
    }
    if (!this.authOk(init)) {
      return Response.json({ message: 'missing auth' }, { status: 401 });
    }
    let rest = url.slice(prefix.length);
    const authenticated = rest.startsWith('authenticated/');
    if (authenticated) rest = rest.slice('authenticated/'.length);
    if (method === 'DELETE' && rest === this.bucket) {
      const payload = typeof init.body === 'string' ? JSON.parse(init.body) : {};
      for (const item of payload.prefixes || []) this.objects.delete(item);
      return Response.json({ message: 'deleted' }, { status: 200 });
    }
    const bucketPrefix = `${this.bucket}/`;
    if (!rest.startsWith(bucketPrefix)) {
      return Response.json({ statusCode: '404', error: 'Bucket not found' }, { status: 400 });
    }
    const key = rest.slice(bucketPrefix.length);

    if (method === 'HEAD') {
      if (!authenticated) return new Response(null, { status: 400 });
      if (this.fail.head) throw new Error('supabase head unavailable');
      const obj = this.objects.get(key);
      if (!obj) return new Response(null, { status: 400 });
      return new Response(null, {
        status: 200,
        headers: {
          'content-length': String(obj.bytes.byteLength),
          etag: obj.etag,
        },
      });
    }

    if (method === 'GET') {
      if (!authenticated) return new Response(null, { status: 400 });
      if (this.fail.get) throw new Error('supabase get unavailable');
      const obj = this.objects.get(key);
      if (!obj) {
        return Response.json({ statusCode: '404', error: 'not_found' }, { status: 400 });
      }
      return new Response(obj.bytes, {
        status: 200,
        headers: {
          'content-length': String(obj.bytes.byteLength),
          etag: obj.etag,
        },
      });
    }

    if (method === 'POST') {
      if (authenticated) return Response.json({ message: 'bad path' }, { status: 400 });
      if (this.putDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, this.putDelayMs));
      }
      if (this.fail.put) throw new Error('supabase put unavailable');
      const headers = new Headers(init.headers || {});
      if (headers.get('x-upsert') !== 'false') {
        return Response.json({ error: 'x-upsert must be false' }, { status: 400 });
      }
      if (this.objects.has(key)) {
        return Response.json(
          { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' },
          { status: 400 },
        );
      }
      const bytes =
        typeof init.body === 'string'
          ? new TextEncoder().encode(init.body)
          : new Uint8Array(init.body || new Uint8Array(0));
      this.seq += 1;
      const etag = `"etag-${this.seq}"`;
      this.objects.set(key, { bytes, etag });
      return Response.json({ Key: `${this.bucket}/${key}` }, { status: 200 });
    }

    return Response.json({ message: 'method not allowed' }, { status: 405 });
  }
}

function makeEnv(overrides = {}) {
  const supa = new MockSupabaseStorage();
  return {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    SUPABASE_BUCKET: BUCKET,
    CONTENT_ORIGIN: CONTENT,
    PUBLISH_TOKEN: TOKEN,
    __supa: supa,
    ...overrides,
  };
}

function mkHandler(env, options = {}) {
  return createHandler({ storageFetchImpl: env.__supa.fetch, ...options });
}

const SAMPLE_HTML =
  '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>سلام</title>' +
  '<style>body{background:#eef;}</style></head><body><h1>سایت آزمایشی</h1>' +
  '<script>document.body.dataset.ready = "1";</script></body></html>';

function publishRequest({
  body,
  token = TOKEN,
  ip = '203.0.113.10',
  contentType = 'application/json',
  headers = {},
} = {}) {
  const h = { 'Content-Type': contentType, 'CF-Connecting-IP': ip, ...headers };
  if (token !== null) h['X-Publish-Token'] = token;
  return new Request(`${PANEL}/api/publish`, {
    method: 'POST',
    headers: h,
    body,
  });
}

function jsonBody(obj) {
  return JSON.stringify(obj);
}

function contentRequest(path, method = 'GET') {
  return new Request(`${CONTENT}${path}`, { method });
}

test('end-to-end: submit HTML -> stored in Supabase Storage mock -> returned URL returns exact HTML', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);

  const res = await handle(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML }) }),
    env,
  );
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.match(data.slug, /^[a-z0-9]{12}$/);
  assert.equal(data.url, `${CONTENT}/${data.slug}`);
  assert.ok(env.__supa.objects.has(`sites/${data.slug}.html`));

  const got = await handle(contentRequest(`/${data.slug}`), env);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), SAMPLE_HTML);

  const head = await handle(contentRequest(`/${data.slug}`, 'HEAD'), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-type'), 'text/html; charset=utf-8');
});

test('panel page is Persian and served with strict headers', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);
  const res = await handle(new Request(`${PANEL}/`), env);
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /lang="fa"/);
  assert.match(html, /dir="rtl"/);
  assert.match(html, /انتشار/);
  assert.match(html, /type="file"/);
  assert.match(html, /text\/html/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.match(res.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  assert.equal(res.headers.get('cache-control'), 'no-store');
});

test('GET /api/config returns public config only', async () => {
  const env = makeEnv({
    TURNSTILE_SECRET: 'super-secret-value',
    TURNSTILE_SITE_KEY: 'public-site-key',
  });
  const handle = mkHandler(env);
  const res = await handle(new Request(`${PANEL}/api/config`), env);
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.equal(text.includes('super-secret-value'), false);
  const data = JSON.parse(text);
  assert.equal(data.turnstileSiteKey, 'public-site-key');
  assert.equal(data.maxHtmlBytes, LIMITS.MAX_HTML_BYTES);
  assert.equal(data.contentOrigin, CONTENT);
});

test('malformed requests: wrong method, content type, invalid JSON, missing html', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);

  const getPublish = await handle(
    new Request(`${PANEL}/api/publish`, { method: 'GET' }),
    env,
  );
  assert.equal(getPublish.status, 405);

  const wrongType = await handle(
    publishRequest({ body: 'hello', contentType: 'text/plain' }),
    env,
  );
  assert.equal(wrongType.status, 415);

  const badJson = await handle(publishRequest({ body: '{not json' }), env);
  assert.equal(badJson.status, 400);
  assert.equal((await badJson.json()).error, 'invalid_json');

  const arrayJson = await handle(publishRequest({ body: '[]' }), env);
  assert.equal(arrayJson.status, 400);

  const missingHtml = await handle(publishRequest({ body: jsonBody({}) }), env);
  assert.equal(missingHtml.status, 400);
  assert.equal((await missingHtml.json()).error, 'invalid_html');

  const fragment = await handle(
    publishRequest({ body: jsonBody({ html: '<div>only fragment</div>' }) }),
    env,
  );
  assert.equal(fragment.status, 400);
  assert.equal((await fragment.json()).error, 'invalid_html');

  const zip = await handle(
    publishRequest({ body: jsonBody({ html: 'PK\u0003\u0004binaryzipdata' }) }),
    env,
  );
  assert.equal(zip.status, 400);
  assert.equal((await zip.json()).error, 'unsupported_format');

  const empty = await handle(
    publishRequest({ body: jsonBody({ html: '' }) }),
    env,
  );
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error, 'empty_html');

  assert.equal(env.__supa.objects.size, 0);
});

test('oversized HTML is rejected by Content-Length and by streamed body limit', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);

  const tooBigHtml = '<html><body>' + 'a'.repeat(LIMITS.MAX_HTML_BYTES) + '</body></html>';
  const body = jsonBody({ html: tooBigHtml });

  const byLength = await handle(publishRequest({ body }), env);
  assert.equal(byLength.status, 413);

  // No Content-Length: stream the body so the reader limit is exercised.
  const stream = new ReadableStream({
    start(controller) {
      const encoder = new TextEncoder();
      const chunk = encoder.encode('x'.repeat(64 * 1024));
      for (let i = 0; i < 10; i++) controller.enqueue(chunk);
      controller.close();
    },
  });
  const req = new Request(`${PANEL}/api/publish`, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/html',
      'X-Publish-Token': TOKEN,
      'CF-Connecting-IP': '203.0.113.11',
    },
    body: stream,
    duplex: 'half',
  });
  const byStream = await handle(req, env);
  assert.equal(byStream.status, 413);
  assert.equal(env.__supa.objects.size, 0);
});

test('invalid slug is rejected; valid custom slug is accepted', async () => {
  const env = makeEnv();
  // Many attempts in one test: use a wide rate limit so slug validation is what is tested.
  const handle = mkHandler(env, {
    rateLimiter: createRateLimiter({ max: 1000 }),
  });

  for (const bad of ['AB', 'UPPER', 'a', 'has space', '../etc', '-start', 'end-', 'a_b', 'x'.repeat(33), 123]) {
    const res = await handle(
      publishRequest({ body: jsonBody({ html: SAMPLE_HTML, slug: bad }) }),
      env,
    );
    assert.equal(res.status, 400, `slug ${JSON.stringify(bad)} should be rejected`);
    assert.equal((await res.json()).error, 'invalid_slug');
  }
  assert.equal(env.__supa.objects.size, 0);

  assert.equal(isValidSlug('my-site-2'), true);
  assert.equal(isValidSlug('abc'), true);

  const ok = await handle(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML, slug: 'my-site' }) }),
    env,
  );
  assert.equal(ok.status, 201);
  assert.equal((await ok.json()).url, `${CONTENT}/my-site`);
});

test('anti-abuse: fails closed without credentials, rejects bad token and Turnstile failure', async () => {
  // No auth configured at all -> publishing disabled (fail closed).
  const unconfigured = makeEnv({ PUBLISH_TOKEN: undefined, TURNSTILE_SECRET: undefined });
  const handleA = mkHandler(unconfigured);
  const disabled = await handleA(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), token: null }),
    unconfigured,
  );
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).error, 'publishing_disabled');
  assert.equal(unconfigured.__supa.objects.size, 0);

  // Wrong static token -> 401.
  const env = makeEnv();
  const handleB = mkHandler(env);
  const wrong = await handleB(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), token: 'wrong-token' }),
    env,
  );
  assert.equal(wrong.status, 401);
  const missing = await handleB(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), token: null }),
    env,
  );
  assert.equal(missing.status, 401);
  assert.equal(env.__supa.objects.size, 0);

  // Turnstile: failed verification -> 403, successful verification -> 201.
  let verifyCalls = 0;
  const turnstileEnv = makeEnv({
    PUBLISH_TOKEN: undefined,
    TURNSTILE_SECRET: 'test-turnstile-secret',
  });
  const rejectingFetch = async (url, init) => {
    verifyCalls += 1;
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(init.method, 'POST');
    const body = new URLSearchParams(init.body.toString());
    assert.equal(body.get('secret'), 'test-turnstile-secret');
    return Response.json({ success: false });
  };
  const handleC = mkHandler(turnstileEnv, { fetchImpl: rejectingFetch });
  const failed = await handleC(
    publishRequest({
      body: jsonBody({ html: SAMPLE_HTML, turnstileToken: 'bad-token' }),
      token: null,
    }),
    turnstileEnv,
  );
  assert.equal(failed.status, 403);
  assert.equal((await failed.json()).error, 'turnstile_failed');

  const noToken = await handleC(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), token: null }),
    turnstileEnv,
  );
  assert.equal(noToken.status, 403);
  assert.equal(verifyCalls, 1);

  // Network error must fail closed.
  const errorFetch = async () => {
    throw new Error('network down');
  };
  const handleD = mkHandler(turnstileEnv, { fetchImpl: errorFetch });
  const netFail = await handleD(
    publishRequest({
      body: jsonBody({ html: SAMPLE_HTML, turnstileToken: 'token' }),
      token: null,
    }),
    turnstileEnv,
  );
  assert.equal(netFail.status, 403);

  const acceptingFetch = async () => Response.json({ success: true });
  const handleE = mkHandler(turnstileEnv, { fetchImpl: acceptingFetch });
  const passed = await handleE(
    publishRequest({
      body: jsonBody({ html: SAMPLE_HTML, turnstileToken: 'good-token' }),
      token: null,
    }),
    turnstileEnv,
  );
  assert.equal(passed.status, 201);
  assert.equal(turnstileEnv.__supa.objects.size, 1);
});

test('rate limit blocks anonymous abuse after the configured maximum', async () => {
  const env = makeEnv();
  let clock = 1_000_000;
  const handle = mkHandler(env, {
    now: () => clock,
    rateLimiter: createRateLimiter({ max: 2, windowMs: 60_000, now: () => clock }),
  });

  const first = await handle(publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), ip: '198.51.100.1' }), env);
  assert.equal(first.status, 201);
  const second = await handle(publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), ip: '198.51.100.1' }), env);
  assert.equal(second.status, 201);
  const third = await handle(publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), ip: '198.51.100.1' }), env);
  assert.equal(third.status, 429);
  assert.equal((await third.json()).error, 'rate_limited');
  assert.ok(third.headers.get('retry-after'));

  // Other IP still allowed.
  const otherIp = await handle(publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), ip: '198.51.100.2' }), env);
  assert.equal(otherIp.status, 201);

  // After window passes, first IP is allowed again.
  clock += 61_000;
  const after = await handle(publishRequest({ body: jsonBody({ html: SAMPLE_HTML }), ip: '198.51.100.1' }), env);
  assert.equal(after.status, 201);
});

test('cross-site overwrite: existing slug is never overwritten and no CORS headers are exposed', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);

  const originalHtml = '<html><body>original owner</body></html>';
  const owner = await handle(
    publishRequest({
      body: jsonBody({ html: originalHtml, slug: 'victim-site' }),
      ip: '203.0.113.20',
    }),
    env,
  );
  assert.equal(owner.status, 201);
  const storedBefore = new TextDecoder().decode(
    env.__supa.objects.get('sites/victim-site.html').bytes,
  );

  // Attacker tries to overwrite the same slug.
  const attacker = await handle(
    publishRequest({
      body: jsonBody({ html: '<html><body>hacked</body></html>', slug: 'victim-site' }),
      ip: '203.0.113.21',
      headers: { Origin: 'https://evil.example' },
    }),
    env,
  );
  assert.equal(attacker.status, 409);
  assert.equal((await attacker.json()).error, 'slug_taken');
  assert.equal(attacker.headers.get('access-control-allow-origin'), null);

  const storedAfter = new TextDecoder().decode(
    env.__supa.objects.get('sites/victim-site.html').bytes,
  );
  assert.equal(storedAfter, storedBefore);

  const fetched = await handle(contentRequest('/victim-site'), env);
  assert.equal(await fetched.text(), originalHtml);

  // Preflight request gets no CORS permission.
  const options = await handle(
    new Request(`${PANEL}/api/publish`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example' },
    }),
    env,
  );
  assert.equal(options.status, 405);
  assert.equal(options.headers.get('access-control-allow-origin'), null);
});

test('content origin: missing object -> 404, invalid slug -> 404, non-GET/HEAD -> 405', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);

  const missing = await handle(contentRequest('/does-not-exist'), env);
  assert.equal(missing.status, 404);
  assert.equal(missing.headers.get('x-content-type-options'), 'nosniff');

  const missingHead = await handle(contentRequest('/does-not-exist', 'HEAD'), env);
  assert.equal(missingHead.status, 404);

  const badSlug = await handle(contentRequest('/Bad_Slug'), env);
  assert.equal(badSlug.status, 404);

  const post = await handle(
    new Request(`${CONTENT}/some-site`, { method: 'POST', body: '<html></html>' }),
    env,
  );
  assert.equal(post.status, 405);
  assert.equal(post.headers.get('allow'), 'GET, HEAD');

  // Panel origin must not serve published content.
  const onPanel = await handle(new Request(`${PANEL}/some-site`), env);
  assert.equal(onPanel.status, 404);
});

test('published HTML response carries strict isolation/security headers and no cookies', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);
  const res = await handle(
    publishRequest({ body: jsonBody({ html: SAMPLE_HTML, slug: 'headers-test' }), ip: '203.0.113.30' }),
    env,
  );
  assert.equal(res.status, 201);

  const got = await handle(contentRequest('/headers-test'), env);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(got.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(got.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(got.headers.get('set-cookie'), null);
  const csp = got.headers.get('content-security-policy');
  assert.match(csp, /sandbox allow-scripts/);
  assert.equal(csp.includes('allow-same-origin'), false);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /frame-ancestors 'none'/);

  const head = await handle(contentRequest('/headers-test', 'HEAD'), env);
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-security-policy'), csp);
});

test('raw text/html publish works with token header and keeps exact bytes', async () => {
  const env = makeEnv();
  const handle = mkHandler(env);
  const res = await handle(
    publishRequest({
      body: SAMPLE_HTML,
      contentType: 'text/html; charset=utf-8',
      headers: { 'X-Publish-Token': TOKEN },
      token: null,
      ip: '203.0.113.40',
    }),
    env,
  );
  assert.equal(res.status, 201);
  const { slug } = await res.json();
  const got = await handle(contentRequest(`/${slug}`), env);
  assert.equal(await got.text(), SAMPLE_HTML);
});

test('generateSlug produces unguessable lowercase slugs and contentHeaders builds safe headers', () => {
  const a = generateSlug();
  const b = generateSlug();
  assert.notEqual(a, b);
  assert.equal(isValidSlug(a), true);
  assert.equal(isValidSlug(b), true);
  const h = contentHeaders('"etag-1"');
  assert.equal(h.ETag, '"etag-1"');
  assert.match(h['Content-Security-Policy'], /^sandbox /);
  assert.equal('Set-Cookie' in h, false);
});


function getPublishRequest(path, params = {}, ip = '203.0.113.70') {
  const url = new URL(`${PANEL}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
  return new Request(url, { method: 'GET', headers: { 'CF-Connecting-IP': ip } });
}

test('GET chunk publishing stores UTF-8 chunks and serves exact published HTML', async () => {
  const env = makeEnv({ GET_PUBLISH_ENABLED: 'true' });
  const handle = mkHandler(env);
  const created = await handle(getPublishRequest('/api/get-publish/new'), env);
  assert.equal(created.status, 200);
  const session = await created.json();
  assert.equal(session.ok, true);
  assert.match(session.id, /^[a-f0-9]{32}$/);
  assert.equal(session.chunkMaxChars, GET_PUBLISH_LIMITS.MAX_CHUNK_CHARS);

  const chars = Array.from(SAMPLE_HTML);
  const chunks = [];
  for (let i = 0; i < chars.length; i += session.chunkMaxChars) {
    chunks.push(chars.slice(i, i + session.chunkMaxChars).join(''));
  }
  for (let i = 0; i < chunks.length; i++) {
    const saved = await handle(getPublishRequest('/api/get-publish/chunk', {
      id: session.id, i, n: chunks.length, d: chunks[i],
    }), env);
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).ok, true);
  }
  const finished = await handle(getPublishRequest('/api/get-publish/finish', {
    id: session.id, n: chunks.length,
  }), env);
  assert.equal(finished.status, 201);
  const published = await finished.json();
  assert.equal(published.url, `${CONTENT}/${session.id}`);
  assert.equal(published.bytes, new TextEncoder().encode(SAMPLE_HTML).byteLength);
  const served = await handle(contentRequest(`/${session.id}`), env);
  assert.equal(served.status, 200);
  assert.equal(await served.text(), SAMPLE_HTML);
  for (let i = 0; i < chunks.length; i++) {
    assert.equal(env.__supa.objects.has(`staging/${session.id}/${String(i).padStart(4, '0')}.part`), false);
  }
  const repeated = await handle(getPublishRequest('/api/get-publish/finish', {
    id: session.id, n: chunks.length,
  }), env);
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).alreadyPublished, true);
});

test('GET chunk publishing rejects missing, conflicting, malformed and oversized input', async () => {
  const env = makeEnv({ GET_PUBLISH_ENABLED: 'true' });
  const handle = mkHandler(env);
  const id = 'a'.repeat(32);
  const missing = await handle(getPublishRequest('/api/get-publish/finish', { id, n: 1 }), env);
  assert.equal(missing.status, 409);
  assert.equal((await missing.json()).missingIndex, 0);
  const invalid = await handle(getPublishRequest('/api/get-publish/chunk', {
    id: 'bad-id', i: 0, n: 1, d: SAMPLE_HTML,
  }), env);
  assert.equal(invalid.status, 400);
  const first = await handle(getPublishRequest('/api/get-publish/chunk', {
    id, i: 0, n: 1, d: SAMPLE_HTML,
  }), env);
  assert.equal(first.status, 200);
  const conflict = await handle(getPublishRequest('/api/get-publish/chunk', {
    id, i: 0, n: 1, d: '<html>different</html>',
  }), env);
  assert.equal(conflict.status, 409);
  const tooMany = await handle(getPublishRequest('/api/get-publish/finish', {
    id, n: GET_PUBLISH_LIMITS.MAX_CHUNKS + 1,
  }), env);
  assert.equal(tooMany.status, 400);
});

test('GET publishing is disabled by default and rejects non-GET methods', async () => {
  const disabled = makeEnv();
  const disabledHandle = mkHandler(disabled);
  const hidden = await disabledHandle(getPublishRequest('/api/get-publish/new'), disabled);
  assert.equal(hidden.status, 404);
  const enabled = makeEnv({ GET_PUBLISH_ENABLED: 'true' });
  const enabledHandle = mkHandler(enabled);
  const wrongMethod = await enabledHandle(new Request(`${PANEL}/api/get-publish/new`, {
    method: 'POST',
  }), enabled);
  assert.equal(wrongMethod.status, 405);
});
