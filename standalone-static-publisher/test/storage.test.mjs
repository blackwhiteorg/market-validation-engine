// Supabase Storage migration tests.
// Verifies REST request shape, private-bucket auth, no-overwrite, error mapping,
// and that the service-role key never reaches client responses.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createHandler,
  createRateLimiter,
  generateSlug,
  getStorageConfig,
  DEFAULT_STORAGE_BUCKET,
} from '../src/worker.mjs';

const PANEL = 'https://panel.example';
const CONTENT = 'https://content.example';
const TOKEN = 'storage-test-token';
const SUPABASE_URL = 'https://storage-test.supabase.co';
const SERVICE_KEY = 'test-service-role-key-not-real';
const BUCKET = 'chatgpt-static-publisher-sites';

const HTML = '<!doctype html><html lang="fa"><head><title>ذخیره</title></head><body>تست</body></html>';

class SupabaseMock {
  constructor() {
    this.bucket = BUCKET;
    this.objects = new Map();
    this.requests = [];
    this.seq = 0;
    this.putDelayMs = 0;
    this.missingHeadStatus = 400;
    this.fail = { head: false, get: false, put: false };
    this.override = null;
    this.fetch = this.fetch.bind(this);
  }
  async fetch(input, init = {}) {
    const url = String(input);
    const method = (init.method || 'GET').toUpperCase();
    const headers = new Headers(init.headers || {});
    this.requests.push({ url, method, headers });
    if (this.override) {
      const out = await this.override({ url, method, headers, init });
      if (out) return out;
    }
    const prefix = `${SUPABASE_URL}/storage/v1/object/`;
    if (!url.startsWith(prefix)) return new Response('bad url', { status: 500 });
    if (headers.get('apikey') !== SERVICE_KEY) return new Response('no apikey', { status: 401 });
    if (headers.get('authorization') !== `Bearer ${SERVICE_KEY}`) {
      return new Response('no bearer', { status: 401 });
    }
    let rest = url.slice(prefix.length);
    const authed = rest.startsWith('authenticated/');
    if (authed) rest = rest.slice('authenticated/'.length);
    if (!rest.startsWith(`${this.bucket}/`)) return new Response('wrong bucket', { status: 400 });
    const key = rest.slice(this.bucket.length + 1);

    if (method === 'HEAD') {
      if (!authed) return new Response(null, { status: 400 });
      if (this.fail.head) throw new Error(`upstream head failed ${SERVICE_KEY}`);
      const obj = this.objects.get(key);
      if (!obj) return new Response(null, { status: this.missingHeadStatus });
      return new Response(null, {
        status: 200,
        headers: { 'content-length': String(obj.bytes.byteLength), etag: obj.etag },
      });
    }
    if (method === 'GET') {
      if (!authed) return new Response(null, { status: 400 });
      if (this.fail.get) {
        return Response.json({ message: `upstream get failed ${SERVICE_KEY}` }, { status: 500 });
      }
      const obj = this.objects.get(key);
      if (!obj) return Response.json({ statusCode: '404' }, { status: 400 });
      return new Response(obj.bytes, {
        status: 200,
        headers: { 'content-length': String(obj.bytes.byteLength), etag: obj.etag },
      });
    }
    if (method === 'POST') {
      if (authed) return new Response('bad path', { status: 400 });
      if (this.putDelayMs) await new Promise((r) => setTimeout(r, this.putDelayMs));
      if (this.fail.put) throw new Error(`upstream put failed ${SERVICE_KEY}`);
      if (headers.get('x-upsert') !== 'false') return new Response('upsert not false', { status: 400 });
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
      this.objects.set(key, { bytes, etag: `"storage-etag-${this.seq}"` });
      return Response.json({ Key: `${this.bucket}/${key}` }, { status: 200 });
    }
    return new Response('method not allowed', { status: 405 });
  }
}

function setup(envOverrides = {}, handlerOptions = {}) {
  const supa = new SupabaseMock();
  supa.bucket = envOverrides.SUPABASE_BUCKET || BUCKET;
  const env = {
    SUPABASE_URL,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    CONTENT_ORIGIN: CONTENT,
    PUBLISH_TOKEN: TOKEN,
    ...envOverrides,
  };
  const handle = createHandler({
    storageFetchImpl: supa.fetch,
    rateLimiter: createRateLimiter({ max: 1000 }),
    ...handlerOptions,
  });
  return { env, handle, supa };
}

function publish(handle, env, { slug, html = HTML, token = TOKEN, ip = '203.0.113.9' } = {}) {
  const headers = { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip };
  if (token !== null) headers['X-Publish-Token'] = token;
  const payload = { html, ...(slug ? { slug } : {}) };
  return handle(
    new Request(`${PANEL}/api/publish`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    }),
    env,
  );
}

function content(handle, env, path, method = 'GET') {
  return handle(new Request(`${CONTENT}${path}`, { method }), env);
}

test('storage request shape: uploads use private bucket path and x-upsert false', async () => {
  const { env, handle, supa } = setup();
  const res = await publish(handle, env, { slug: 'shape-site' });
  assert.equal(res.status, 201);
  assert.equal((await res.json()).slug, 'shape-site');

  const headReq = supa.requests.find((r) => r.method === 'HEAD');
  assert.equal(
    headReq.url,
    `${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/sites/shape-site.html`,
  );
  assert.equal(headReq.headers.get('apikey'), SERVICE_KEY);
  assert.equal(headReq.headers.get('authorization'), `Bearer ${SERVICE_KEY}`);

  const putReq = supa.requests.find((r) => r.method === 'POST');
  assert.equal(putReq.url, `${SUPABASE_URL}/storage/v1/object/${BUCKET}/sites/shape-site.html`);
  assert.equal(putReq.headers.get('x-upsert'), 'false');
  assert.equal(putReq.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(putReq.headers.get('authorization'), `Bearer ${SERVICE_KEY}`);

  const got = await content(handle, env, '/shape-site');
  assert.equal(got.status, 200);
  assert.equal(await got.text(), HTML);
  const getReq = supa.requests.find((r) => r.method === 'GET');
  assert.equal(
    getReq.url,
    `${SUPABASE_URL}/storage/v1/object/authenticated/${BUCKET}/sites/shape-site.html`,
  );
  for (const r of supa.requests) {
    assert.equal(r.url.includes('/object/public/'), false);
    assert.equal(r.url.includes(SERVICE_KEY), false);
  }
});

test('storage config: default private bucket name and missing/invalid config fail closed', async () => {
  const defaulted = getStorageConfig({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY });
  assert.equal(defaulted.bucket, DEFAULT_STORAGE_BUCKET);
  assert.equal(DEFAULT_STORAGE_BUCKET, BUCKET);
  assert.equal(getStorageConfig({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: '' }), null);
  assert.equal(getStorageConfig({ SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY }), null);
  assert.equal(
    getStorageConfig({
      SUPABASE_URL: 'http://insecure.example',
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
    }),
    null,
  );
  assert.equal(
    getStorageConfig({
      SUPABASE_URL,
      SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
      SUPABASE_BUCKET: 'Bad/Bucket',
    }),
    null,
  );

  for (const overrides of [
    { SUPABASE_SERVICE_ROLE_KEY: undefined },
    { SUPABASE_URL: undefined },
    { SUPABASE_BUCKET: 'other-bucket' },
  ]) {
    const { env, handle, supa } = setup(overrides);
    const res = await publish(handle, env, { slug: 'config-site' });
    if (overrides.SUPABASE_BUCKET) {
      // A valid different bucket must be used instead of the default.
      assert.equal(res.status, 201);
      assert.ok(supa.requests.every((r) => r.url.includes('/other-bucket/')));
    } else {
      assert.equal(res.status, 503);
      assert.equal((await res.json()).error, 'storage_not_configured');
      assert.equal(supa.requests.length, 0);
    }
  }

  const { env, handle } = setup({ SUPABASE_SERVICE_ROLE_KEY: undefined });
  const read = await content(handle, env, '/any-site');
  assert.equal(read.status, 404);
});

test('storage HEAD 404 and 400 both mean missing; existing slug returns 409 without upload', async () => {
  const { env, handle, supa } = setup();
  supa.missingHeadStatus = 404;
  const first = await publish(handle, env, { slug: 'missing-head' });
  assert.equal(first.status, 201);

  supa.requests.length = 0;
  const dup = await publish(handle, env, { slug: 'missing-head', html: '<html><body>new</body></html>' });
  assert.equal(dup.status, 409);
  assert.equal((await dup.json()).error, 'slug_taken');
  assert.equal(supa.requests.some((r) => r.method === 'POST'), false);
  assert.equal(await (await content(handle, env, '/missing-head')).text(), HTML);
});

test('server-side no-overwrite: two isolates racing the same slug yield one 201 and one 409', async () => {
  const { env, supa } = setup();
  supa.putDelayMs = 25;
  const handleA = createHandler({
    storageFetchImpl: supa.fetch,
    rateLimiter: createRateLimiter({ max: 1000 }),
  });
  const handleB = createHandler({
    storageFetchImpl: supa.fetch,
    rateLimiter: createRateLimiter({ max: 1000 }),
  });
  const htmlA = '<html><body>isolate-A</body></html>';
  const htmlB = '<html><body>isolate-B</body></html>';
  const [a, b] = await Promise.all([
    publish(handleA, env, { slug: 'race-site', html: htmlA, ip: '198.51.100.1' }),
    publish(handleB, env, { slug: 'race-site', html: htmlB, ip: '198.51.100.2' }),
  ]);
  assert.deepEqual([a.status, b.status].sort(), [201, 409]);
  assert.equal(supa.requests.filter((r) => r.method === 'POST').length, 2);
  const stored = new TextDecoder().decode(supa.objects.get('sites/race-site.html').bytes);
  assert.ok(stored === htmlA || stored === htmlB);
  assert.equal(await (await content(handleA, env, '/race-site')).text(), stored);
});

test('duplicate upload responses from Supabase map to slug_taken for custom slugs', async () => {
  const variants = [
    { status: 409, body: { message: 'conflict' } },
    { status: 400, body: { statusCode: '409', message: 'The resource already exists' } },
    { status: 400, body: { statusCode: '409' } },
    { status: 400, body: { error: 'Duplicate' } },
    { status: 422, body: { message: 'duplicate key value' } },
  ];
  for (const [i, variant] of variants.entries()) {
    const { env, handle, supa } = setup();
    supa.override = async ({ method }) => {
      if (method !== 'POST') return null;
      return Response.json(variant.body, { status: variant.status });
    };
    const res = await publish(handle, env, { slug: `dup-slug-${i}` });
    assert.equal(res.status, 409, JSON.stringify(variant));
    assert.equal((await res.json()).error, 'slug_taken');
    assert.equal(supa.objects.size, 0);
  }
});

test('random slug collision retries with a new slug without overwriting', async () => {
  let n = 0;
  const cryptoImpl = {
    getRandomValues(bytes) {
      n += 1;
      bytes.fill(n);
      return bytes;
    },
  };
  const { env, handle, supa } = setup({}, { cryptoImpl });
  const slugFor = (value) =>
    generateSlug({ getRandomValues: (bytes) => bytes.fill(value) });
  const takenSlug = slugFor(1);
  const freeSlug = slugFor(2);
  const takenHtml = '<html><body>taken</body></html>';
  supa.objects.set(`sites/${takenSlug}.html`, {
    bytes: new TextEncoder().encode(takenHtml),
    etag: '"existing"',
  });

  const res = await publish(handle, env, { html: '<html><body>fresh</body></html>' });
  assert.equal(res.status, 201);
  const data = await res.json();
  assert.equal(data.slug, freeSlug);
  assert.notEqual(data.slug, takenSlug);
  assert.equal(await (await content(handle, env, `/${takenSlug}`)).text(), takenHtml);
});

test('storage failures map to safe errors and never expose the service key or upstream text', async () => {
  const { env, handle, supa } = setup();
  const ok = await publish(handle, env, { slug: 'failure-site' });
  assert.equal(ok.status, 201);

  supa.fail.get = true;
  const readFail = await content(handle, env, '/failure-site');
  assert.equal(readFail.status, 404);
  const readBody = await readFail.text();
  assert.equal(readBody.includes(SERVICE_KEY), false);
  assert.equal(readBody.includes('upstream get failed'), false);
  supa.fail.get = false;

  supa.fail.head = true;
  const headFail = await publish(handle, env, { slug: 'new-site-1' });
  assert.equal(headFail.status, 503);
  assert.equal((await headFail.json()).error, 'storage_unavailable');
  const headText = JSON.stringify([...headFail.headers]);
  assert.equal(headText.includes(SERVICE_KEY), false);
  supa.fail.head = false;

  supa.fail.put = true;
  const putFail = await publish(handle, env, { slug: 'new-site-1', ip: '203.0.113.11' });
  assert.equal(putFail.status, 503);
  const putText = await putFail.text();
  assert.equal(putText.includes('storage_unavailable'), true);
  assert.equal(putText.includes(SERVICE_KEY), false);
  assert.equal(putText.includes('upstream put failed'), false);
  supa.fail.put = false;

  // Retry after failure succeeds (reservation was released).
  const retry = await publish(handle, env, { slug: 'new-site-1', ip: '203.0.113.12' });
  assert.equal(retry.status, 201);

  // 401/403 from Supabase is an outage, not a missing object/duplicate.
  const bad = setup();
  bad.supa.override = async () => new Response('forbidden', { status: 403 });
  const denied = await publish(bad.handle, bad.env, { slug: 'denied-site' });
  assert.equal(denied.status, 503);
  assert.equal((await denied.json()).error, 'storage_unavailable');
});

test('non-duplicate 400 upload is storage_unavailable; key never appears in client surfaces', async () => {
  const { env, handle, supa } = setup({
    TURNSTILE_SITE_KEY: 'public-key',
  });
  supa.override = async ({ method }) => {
    if (method !== 'POST') return null;
    return Response.json({ statusCode: '400', message: 'Invalid mime type' }, { status: 400 });
  };
  const res = await publish(handle, env, { slug: 'mime-site' });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'storage_unavailable');

  const surfaces = [
    await (await handle(new Request(`${PANEL}/`), env)).text(),
    await (await handle(new Request(`${PANEL}/api/config`), env)).text(),
    await (await content(handle, env, '/mime-site')).text(),
    await (await content(handle, env, '/missing-page')).text(),
  ];
  for (const text of surfaces) {
    assert.equal(text.includes(SERVICE_KEY), false);
    assert.equal(text.includes('SUPABASE_SERVICE_ROLE_KEY'), false);
    assert.equal(text.includes('turnstile-secret-not-real'), false);
  }
});

test('invalid or oversized HTML never calls Supabase Storage', async () => {
  const { env, handle, supa } = setup();
  const bad = await publish(handle, env, { slug: null, html: '<div>fragment</div>' });
  assert.equal(bad.status, 400);
  const over = await publish(handle, env, {
    slug: null,
    html: '<html><body>' + 'a'.repeat(512 * 1024) + '</body></html>',
  });
  assert.equal(over.status, 413);
  assert.equal(supa.requests.length, 0);
});
