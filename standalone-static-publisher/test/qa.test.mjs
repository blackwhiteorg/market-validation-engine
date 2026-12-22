// Independent QA suite for Issue #941.
// Does not reuse helpers from worker.test.mjs; runs without Cloudflare credentials.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHandler,
  createRateLimiter,
  LIMITS,
} from '../src/worker.mjs';

const PANEL = 'https://panel.example';
const CONTENT = 'https://content.example';
const TOKEN = 'qa-test-token';

class MockR2 {
  constructor() {
    this.objects = new Map();
    this.seq = 0;
    this.putDelayMs = 0;
    this.fail = { head: false, get: false, put: false };
  }
  async head(key) {
    if (this.fail.head) throw new Error('r2 head unavailable');
    const obj = this.objects.get(key);
    if (!obj) return null;
    return { key, etag: obj.etag, size: obj.bytes.byteLength };
  }
  async get(key) {
    if (this.fail.get) throw new Error('r2 get unavailable');
    const obj = this.objects.get(key);
    if (!obj) return null;
    return {
      key,
      etag: obj.etag,
      size: obj.bytes.byteLength,
      body: new Response(obj.bytes).body,
      async text() {
        return new TextDecoder().decode(obj.bytes);
      },
    };
  }
  async put(key, value) {
    if (this.putDelayMs) {
      await new Promise((resolve) => setTimeout(resolve, this.putDelayMs));
    }
    if (this.fail.put) throw new Error('r2 put unavailable');
    const bytes =
      typeof value === 'string' ? new TextEncoder().encode(value) : new Uint8Array(value);
    this.seq += 1;
    const etag = `"qa-etag-${this.seq}"`;
    this.objects.set(key, { bytes, etag });
    return { key, etag };
  }
}

function makeEnv(overrides = {}) {
  return {
    SITES: new MockR2(),
    CONTENT_ORIGIN: CONTENT,
    PUBLISH_TOKEN: TOKEN,
    ...overrides,
  };
}

const PERSIAN_HTML =
  '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8">' +
  '<title>تست مستقل</title><style>body{font-family:Tahoma}</style></head>' +
  '<body><h1>سلام دنیا</h1><script>document.title="ok";</script></body></html>';

function publishReq({
  body = JSON.stringify({ html: PERSIAN_HTML }),
  token = TOKEN,
  ip = '198.51.100.10',
  contentType = 'application/json',
  headers = {},
  method = 'POST',
} = {}) {
  const h = { 'CF-Connecting-IP': ip, ...headers };
  if (contentType !== null) h['Content-Type'] = contentType;
  if (token !== null) h['X-Publish-Token'] = token;
  return new Request(`${PANEL}/api/publish`, { method, headers: h, body });
}

function contentReq(path, method = 'GET') {
  return new Request(`${CONTENT}${path}`, { method });
}

const wideLimiter = () => createRateLimiter({ max: 1000 });

test('QA E2E: paste HTML -> publish -> returned URL serves exact bytes (GET and HEAD)', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });

  const res = await handle(publishReq(), env);
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.match(data.slug, /^[a-z0-9]{12}$/);
  assert.equal(data.url, `${CONTENT}/${data.slug}`);
  assert.ok(env.SITES.objects.has(`sites/${data.slug}.html`));

  const got = await handle(contentReq(`/${data.slug}`), env);
  assert.equal(got.status, 200);
  assert.equal(await got.text(), PERSIAN_HTML);
  assert.equal(got.headers.get('content-type'), 'text/html; charset=utf-8');

  const expectedBytes = new TextEncoder().encode(PERSIAN_HTML).byteLength;
  const head = await handle(contentReq(`/${data.slug}`, 'HEAD'), env);
  assert.equal(head.status, 200);
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), String(expectedBytes));
});

test('QA headers: published content is sandboxed, uncacheable-by-nosniff, no cookies, no CORS', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });

  const pub = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-headers' }) }),
    env,
  );
  assert.equal(pub.status, 201);
  assert.equal(pub.headers.get('set-cookie'), null);
  assert.equal(pub.headers.get('access-control-allow-origin'), null);

  const res = await handle(contentReq('/qa-headers'), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(res.headers.get('cache-control'), 'public, max-age=300');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(res.headers.get('cross-origin-resource-policy'), 'same-origin');
  assert.equal(res.headers.get('set-cookie'), null);
  assert.equal(res.headers.get('access-control-allow-origin'), null);
  assert.ok(res.headers.get('etag'));
  const csp = res.headers.get('content-security-policy');
  assert.match(csp, /(^|;)\s*sandbox\b/);
  assert.match(csp, /sandbox allow-scripts/);
  assert.equal(csp.includes('allow-same-origin'), false);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /base-uri 'none'/);
});

test('QA origin separation: content host serves only GET/HEAD and panel host never serves content', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const pub = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-origin' }) }),
    env,
  );
  assert.equal(pub.status, 201);

  // Content host rejects write methods and API paths.
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const res = await handle(
      new Request(`${CONTENT}/qa-origin`, { method, body: method === 'OPTIONS' ? undefined : 'x' }),
      env,
    );
    assert.equal(res.status, 405, `${method} on content origin`);
    assert.equal(res.headers.get('allow'), 'GET, HEAD');
  }
  const publishOnContent = await handle(
    new Request(`${CONTENT}/api/publish`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Publish-Token': TOKEN },
      body: JSON.stringify({ html: PERSIAN_HTML }),
    }),
    env,
  );
  assert.equal(publishOnContent.status, 405);

  // Panel host must not serve published HTML.
  const onPanel = await handle(new Request(`${PANEL}/qa-origin`), env);
  assert.equal(onPanel.status, 404);
  const panelJson = await onPanel.json();
  assert.equal(panelJson.error, 'not_found');

  // Traversal / invalid / missing paths -> 404 with security headers.
  for (const p of ['/missing-site', '/Bad_Slug', '/..%2Fsites%2Fqa-origin', '/sites/qa-origin.html']) {
    const res = await handle(contentReq(p), env);
    assert.equal(res.status, 404, p);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  }
});

test('QA validation: malformed bodies, media types, empty/NUL/ZIP/fragment, size limits', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });

  const cases = [
    [{ method: 'GET', body: null }, 405],
    [{ contentType: 'text/plain', body: 'hello' }, 415],
    [{ contentType: 'application/x-www-form-urlencoded', body: 'html=x' }, 415],
    [{ contentType: null, body: JSON.stringify({ html: PERSIAN_HTML }) }, 415],
    [{ body: '{"html":"<html>' }, 400], // truncated JSON
    [{ body: 'not json at all' }, 400],
    [{ body: '"just a string"' }, 400],
    [{ body: 'null' }, 400],
    [{ body: '[]' }, 400],
    [{ body: '{}' }, 400],
    [{ body: JSON.stringify({ html: '' }) }, 400],
    [{ body: JSON.stringify({ html: '<div>fragment</div>' }) }, 400],
    [{ body: JSON.stringify({ html: 'PK\u0003\u0004zip-bytes' }) }, 400],
    [{ body: JSON.stringify({ html: '<html>\u0000</html>' }) }, 400],
    [{ contentType: 'text/html', body: '<div>no html root</div>' }, 400],
  ];
  for (const [opts, expected] of cases) {
    const res = await handle(publishReq(opts), env);
    assert.equal(res.status, expected, JSON.stringify(opts).slice(0, 80));
    assert.equal(res.headers.get('content-type'), 'application/json; charset=utf-8');
  }
  assert.equal(env.SITES.objects.size, 0);

  // Oversized via Content-Length and via streamed body (no Content-Length).
  const bigJson = JSON.stringify({
    html: '<html><body>' + 'a'.repeat(LIMITS.MAX_HTML_BYTES) + '</body></html>',
  });
  const byLength = await handle(publishReq({ body: bigJson }), env);
  assert.equal(byLength.status, 413);

  const stream = new ReadableStream({
    start(controller) {
      const chunk = new TextEncoder().encode('x'.repeat(64 * 1024));
      for (let i = 0; i < 10; i++) controller.enqueue(chunk);
      controller.close();
    },
  });
  const byStream = await handle(
    new Request(`${PANEL}/api/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/html',
        'X-Publish-Token': TOKEN,
        'CF-Connecting-IP': '198.51.100.20',
      },
      body: stream,
      duplex: 'half',
    }),
    env,
  );
  assert.equal(byStream.status, 413);

  // Erroring request stream -> 400, not an uncaught exception.
  const broken = new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('<html><body>partial'));
      controller.error(new Error('client disconnected'));
    },
  });
  const brokenRes = await handle(
    new Request(`${PANEL}/api/publish`, {
      method: 'POST',
      headers: {
        'Content-Type': 'text/html',
        'X-Publish-Token': TOKEN,
        'CF-Connecting-IP': '198.51.100.21',
      },
      body: broken,
      duplex: 'half',
    }),
    env,
  );
  assert.equal(brokenRes.status, 400);
  assert.equal(env.SITES.objects.size, 0);
});

test('QA size boundary: raw HTML exactly at MAX_HTML_BYTES is accepted, +1 byte is rejected', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const prefix = '<html><body>';
  const suffix = '</body></html>';
  const exactBody = prefix + 'b'.repeat(LIMITS.MAX_HTML_BYTES - prefix.length - suffix.length) + suffix;
  assert.equal(new TextEncoder().encode(exactBody).byteLength, LIMITS.MAX_HTML_BYTES);

  const ok = await handle(
    publishReq({
      body: exactBody,
      contentType: 'text/html; charset=utf-8',
      token: null,
      headers: { 'X-Publish-Token': TOKEN },
    }),
    env,
  );
  assert.equal(ok.status, 201);
  const { slug } = await ok.json();
  const got = await handle(contentReq(`/${slug}`), env);
  assert.equal(await got.text(), exactBody);

  const overBody = prefix + 'b'.repeat(LIMITS.MAX_HTML_BYTES - prefix.length - suffix.length + 1) + suffix;
  const over = await handle(
    publishReq({
      body: overBody,
      contentType: 'text/html; charset=utf-8',
      token: null,
      headers: { 'X-Publish-Token': TOKEN },
    }),
    env,
  );
  assert.equal(over.status, 413);
  assert.equal((await over.json()).error, 'html_too_large');
});

test('QA slug validation: invalid slugs rejected, 3 and 32 char slugs accepted', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const badSlugs = ['a', 'ab', 'AB', 'Upper', 'a b', '-abc', 'abc-', 'a_b', 'a.b', '../x', 'x'.repeat(33), 42, true, {}];
  for (const slug of badSlugs) {
    const res = await handle(
      publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug }) }),
      env,
    );
    assert.equal(res.status, 400, `slug ${JSON.stringify(slug)}`);
    assert.equal((await res.json()).error, 'invalid_slug');
  }
  assert.equal(env.SITES.objects.size, 0);

  for (const slug of ['abc', 'a'.repeat(32), 'my-site-2']) {
    const res = await handle(
      publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug }) }),
      env,
    );
    assert.equal(res.status, 201, slug);
  }
});

test('QA overwrite: existing custom slug returns 409 and stored HTML stays unchanged', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const first = '<html><body>owner-one</body></html>';
  const second = '<html><body>attacker-two</body></html>';

  const a = await handle(publishReq({ body: JSON.stringify({ html: first, slug: 'qa-owner' }) }), env);
  assert.equal(a.status, 201);
  const b = await handle(
    publishReq({
      body: JSON.stringify({ html: second, slug: 'qa-owner' }),
      ip: '198.51.100.30',
      headers: { Origin: 'https://evil.example' },
    }),
    env,
  );
  assert.equal(b.status, 409);
  assert.equal((await b.json()).error, 'slug_taken');
  assert.equal(b.headers.get('access-control-allow-origin'), null);
  assert.equal(await (await handle(contentReq('/qa-owner'), env)).text(), first);
});

test('QA concurrency: two parallel publishes with the same custom slug cannot overwrite each other', async () => {
  const env = makeEnv();
  env.SITES.putDelayMs = 30;
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const htmlA = '<html><body>concurrent-A</body></html>';
  const htmlB = '<html><body>concurrent-B</body></html>';

  const [r1, r2] = await Promise.all([
    handle(publishReq({ body: JSON.stringify({ html: htmlA, slug: 'qa-race' }), ip: '198.51.100.40' }), env),
    handle(publishReq({ body: JSON.stringify({ html: htmlB, slug: 'qa-race' }), ip: '198.51.100.41' }), env),
  ]);
  const statuses = [r1.status, r2.status].sort();
  assert.deepEqual(statuses, [201, 409]);
  const stored = new TextDecoder().decode(env.SITES.objects.get('sites/qa-race.html').bytes);
  assert.ok(stored === htmlA || stored === htmlB);
  const served = await (await handle(contentReq('/qa-race'), env)).text();
  assert.equal(served, stored);
});

test('QA random slug collision never overwrites and fails closed after retries', async () => {
  const env = makeEnv();
  // Deterministic bytes -> generateSlug always returns the same slug.
  const fixedCrypto = { getRandomValues: (bytes) => bytes.fill(7) };
  const handle = createHandler({ cryptoImpl: fixedCrypto, rateLimiter: wideLimiter() });

  const first = await handle(publishReq(), env);
  assert.equal(first.status, 201);
  const firstSlug = (await first.json()).slug;
  const original = new TextDecoder().decode(
    env.SITES.objects.get(`sites/${firstSlug}.html`).bytes,
  );

  const second = await handle(publishReq({ body: JSON.stringify({ html: '<html><body>different</body></html>' }) }), env);
  assert.equal(second.status, 503);
  assert.equal((await second.json()).error, 'slug_generation_failed');
  const after = new TextDecoder().decode(
    env.SITES.objects.get(`sites/${firstSlug}.html`).bytes,
  );
  assert.equal(after, original);
});

test('QA R2 failures: read errors do not leak, write/head errors return JSON 503 storage_unavailable', async () => {
  const env = makeEnv();
  const handle = createHandler({ rateLimiter: wideLimiter() });
  const pub = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-r2-site' }) }),
    env,
  );
  assert.equal(pub.status, 201);

  // Content read failure -> generic 404, no internal error text.
  env.SITES.fail.get = true;
  const readFail = await handle(contentReq('/qa-r2-site'), env);
  assert.equal(readFail.status, 404);
  const readText = await readFail.text();
  assert.equal(readText.includes('r2 get unavailable'), false);
  env.SITES.fail.get = false;

  // Publish with failing head -> JSON 503, no internal error text.
  env.SITES.fail.head = true;
  const headFail = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-r2-new' }), ip: '198.51.100.50' }),
    env,
  );
  assert.equal(headFail.status, 503);
  const headBody = await headFail.text();
  assert.equal(JSON.parse(headBody).error, 'storage_unavailable');
  assert.equal(headBody.includes('r2 head unavailable'), false);
  env.SITES.fail.head = false;

  // Publish with failing put -> JSON 503; the in-flight reservation is released so retry works.
  env.SITES.fail.put = true;
  const putFail = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-r2-new' }), ip: '198.51.100.51' }),
    env,
  );
  assert.equal(putFail.status, 503);
  assert.equal((await putFail.json()).error, 'storage_unavailable');
  assert.equal(env.SITES.objects.has('sites/qa-r2-new.html'), false);
  env.SITES.fail.put = false;

  const retry = await handle(
    publishReq({ body: JSON.stringify({ html: PERSIAN_HTML, slug: 'qa-r2-new' }), ip: '198.51.100.52' }),
    env,
  );
  assert.equal(retry.status, 201);
});

test('QA anti-abuse: fail closed, token auth, Turnstile failures fail closed, no CORS, rate limit', async () => {
  // 1) No credentials configured -> disabled.
  const disabledEnv = makeEnv({ PUBLISH_TOKEN: undefined, TURNSTILE_SECRET: undefined });
  const handleA = createHandler({ rateLimiter: wideLimiter() });
  const disabled = await handleA(publishReq({ token: null }), disabledEnv);
  assert.equal(disabled.status, 503);
  assert.equal((await disabled.json()).error, 'publishing_disabled');
  assert.equal(disabledEnv.SITES.objects.size, 0);

  // 2) Missing content origin -> 503.
  const noOriginEnv = makeEnv({ CONTENT_ORIGIN: undefined });
  const noOrigin = await handleA(publishReq(), noOriginEnv);
  assert.equal(noOrigin.status, 503);
  assert.equal((await noOrigin.json()).error, 'content_origin_not_configured');

  // 3) Token auth: missing/wrong token -> 401; no CORS; OPTIONS -> 405.
  const tokenEnv = makeEnv();
  const handleB = createHandler({ rateLimiter: wideLimiter() });
  for (const token of [null, 'wrong', '']) {
    const res = await handleB(publishReq({ token }), tokenEnv);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  }
  const preflight = await handleB(
    new Request(`${PANEL}/api/publish`, {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' },
    }),
    tokenEnv,
  );
  assert.equal(preflight.status, 405);
  assert.equal(preflight.headers.get('access-control-allow-origin'), null);
  assert.equal(tokenEnv.SITES.objects.size, 0);

  // 4) Turnstile: no token / rejected / network error / non-2xx / timeout-abort -> fail closed.
  const turnstileEnv = makeEnv({ PUBLISH_TOKEN: undefined, TURNSTILE_SECRET: 'qa-secret' });
  const body = (token) =>
    JSON.stringify({ html: PERSIAN_HTML, ...(token === undefined ? {} : { turnstileToken: token }) });

  const rejectFetch = async () => Response.json({ success: false });
  const hReject = createHandler({ fetchImpl: rejectFetch, rateLimiter: wideLimiter() });
  for (const payload of [body(undefined), body('')]) {
    const res = await hReject(publishReq({ body: payload, token: null }), turnstileEnv);
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'turnstile_failed');
  }

  const badStatusFetch = async () => new Response('upstream error', { status: 500 });
  const hBadStatus = createHandler({ fetchImpl: badStatusFetch, rateLimiter: wideLimiter() });
  const badStatus = await hBadStatus(publishReq({ body: body('tok'), token: null }), turnstileEnv);
  assert.equal(badStatus.status, 403);

  const networkFetch = async () => {
    throw new Error('network down');
  };
  const hNet = createHandler({ fetchImpl: networkFetch, rateLimiter: wideLimiter() });
  const net = await hNet(publishReq({ body: body('tok'), token: null }), turnstileEnv);
  assert.equal(net.status, 403);

  const abortFetch = async (_url, init) => {
    // Simulate an aborted/timed-out request; verifyTurnstile must treat it as failure.
    init.signal.throwIfAborted();
    throw new DOMException('aborted', 'AbortError');
  };
  const hAbort = createHandler({ fetchImpl: abortFetch, rateLimiter: wideLimiter() });
  const aborted = await hAbort(publishReq({ body: body('tok'), token: null }), turnstileEnv);
  assert.equal(aborted.status, 403);
  assert.equal(turnstileEnv.SITES.objects.size, 0);

  // 5) Turnstile success stores the site.
  const okFetch = async (url, init) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    assert.equal(init.method, 'POST');
    return Response.json({ success: true });
  };
  const hOk = createHandler({ fetchImpl: okFetch, rateLimiter: wideLimiter() });
  const ok = await hOk(publishReq({ body: body('good-token'), token: null }), turnstileEnv);
  assert.equal(ok.status, 201);

  // 6) Rate limit per IP with Retry-After and reset after window.
  const rlEnv = makeEnv();
  let clock = 5_000_000;
  const hRl = createHandler({
    now: () => clock,
    rateLimiter: createRateLimiter({ max: 2, windowMs: 60_000, now: () => clock }),
  });
  assert.equal((await hRl(publishReq({ ip: '203.0.113.7' }), rlEnv)).status, 201);
  assert.equal((await hRl(publishReq({ ip: '203.0.113.7' }), rlEnv)).status, 201);
  const limited = await hRl(publishReq({ ip: '203.0.113.7' }), rlEnv);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).error, 'rate_limited');
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await hRl(publishReq({ ip: '203.0.113.8' }), rlEnv)).status, 201);
  clock += 61_000;
  assert.equal((await hRl(publishReq({ ip: '203.0.113.7' }), rlEnv)).status, 201);
});

test('QA config: /api/config exposes only public config and panel stays on panel origin', async () => {
  const env = makeEnv({
    TURNSTILE_SECRET: 'qa-super-secret',
    TURNSTILE_SITE_KEY: 'qa-public-site-key',
  });
  const handle = createHandler({ rateLimiter: wideLimiter() });

  const res = await handle(new Request(`${PANEL}/api/config`), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const text = await res.text();
  assert.equal(text.includes('qa-super-secret'), false);
  const cfg = JSON.parse(text);
  assert.deepEqual(Object.keys(cfg).sort(), ['contentOrigin', 'maxHtmlBytes', 'turnstileSiteKey']);
  assert.equal(cfg.turnstileSiteKey, 'qa-public-site-key');
  assert.equal(cfg.contentOrigin, CONTENT);

  const panel = await handle(new Request(`${PANEL}/`), env);
  assert.equal(panel.status, 200);
  assert.match(await panel.text(), /lang="fa"/);
  assert.equal(panel.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(panel.headers.get('cache-control'), 'no-store');
  assert.equal(panel.headers.get('access-control-allow-origin'), null);

  // Content origin must not expose the panel or config.
  const cfgOnContent = await handle(new Request(`${CONTENT}/api/config`), env);
  assert.equal(cfgOnContent.status, 404);
  const panelOnContent = await handle(new Request(`${CONTENT}/`), env);
  assert.equal(panelOnContent.status, 404);
});
