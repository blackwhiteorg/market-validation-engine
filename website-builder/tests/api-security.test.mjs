import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/api.mjs';

const make = (clock) => {
  const app = createApp({ now: () => new Date(clock.t) });
  return app;
};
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
const signup = async (app, email) => {
  const r = await call(app, 'POST', '/auth/signup', { body: { email, password: 'passw0rd-123' } });
  assert.equal(r.status, 201);
  return { cookie: r.headers.get('set-cookie').match(/mve_session=([^;]+)/)[1], csrf: r.headers.get('x-csrf-token'), user: r.body.user };
};
const newSite = async (app, u, name, idem) => {
  const r = await call(app, 'POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem, body: { name, site_type: 'corporate' } });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return r.body.site;
};
const reqBody = { request_text: 'متن نمونه غیرواقعی برای آزمون جداسازی مستأجر', task_type: 'site_change', language: 'fa' };

test('cross-tenant negative matrix for sites and task request routes (404, no data leakage)', async () => {
  const clock = { t: Date.UTC(2026, 0, 1) };
  const app = make(clock);
  const a = await signup(app, 'sec-a@example.test');
  const b = await signup(app, 'sec-b@example.test');
  const siteA = await newSite(app, a, 'Synthetic Site A', 'sec-site-a-0001');
  const siteB = await newSite(app, b, 'Synthetic Site B', 'sec-site-b-0001');
  // B creates a private task in site B.
  const made = await call(app, 'POST', `/sites/${siteB.id}/requests`, {
    cookie: b.cookie, csrf: b.csrf, idem: 'sec-task-b-0001', body: reqBody,
  });
  assert.equal(made.status, 202, JSON.stringify(made.body));
  const taskB = made.body.task;
  // A attempts every site-B resource and task path.
  const attempts = [
    ['GET', `/sites/${siteB.id}`, undefined],
    ['PATCH', `/sites/${siteB.id}`, { name: 'hacked' }],
    ['DELETE', `/sites/${siteB.id}`, undefined],
    ['GET', `/sites/${siteB.id}/requests`, undefined],
    ['GET', `/sites/${siteB.id}/tasks`, undefined],
    ['GET', `/sites/${siteB.id}/tasks/${taskB.id}`, undefined],
    ['GET', `/sites/${siteB.id}/tasks/${taskB.id}/events`, undefined],
    ['POST', `/sites/${siteB.id}/requests`, reqBody],
    // IDOR: B's task id mounted under A's own site path.
    ['GET', `/sites/${siteA.id}/tasks/${taskB.id}`, undefined],
    ['GET', `/sites/${siteA.id}/tasks/${taskB.id}/events`, undefined],
  ];
  for (const [method, path, body] of attempts) {
    const r = await call(app, method, path, {
      cookie: a.cookie, csrf: a.csrf, idem: 'sec-attack-0001', body,
    });
    assert.equal(r.status, 404, `${method} ${path} => ${r.status}`);
    assert.equal(r.body.error.code, 'not_found');
    assert.ok(!JSON.stringify(r.body).includes(reqBody.request_text));
    assert.ok(!JSON.stringify(r.body).includes(siteB.id));
  }
  // B's data is unchanged and still listed only for B.
  const bSite = await call(app, 'GET', `/sites/${siteB.id}`, { cookie: b.cookie });
  assert.equal(bSite.body.site.name, 'Synthetic Site B');
  const bTasks = await call(app, 'GET', `/sites/${siteB.id}/tasks`, { cookie: b.cookie });
  assert.deepEqual(bTasks.body.data.map((t) => t.id), [taskB.id]);
  const aTasks = await call(app, 'GET', `/sites/${siteA.id}/tasks`, { cookie: a.cookie });
  assert.equal(aTasks.status, 200);
  assert.equal(aTasks.body.data.length, 0);
  const aList = await call(app, 'GET', '/sites', { cookie: a.cookie });
  assert.deepEqual(aList.body.data.map((s) => s.id), [siteA.id]);
});

test('site_id tampering and ownership fields in body are rejected/ignored; viewer cannot write', async () => {
  const clock = { t: Date.UTC(2026, 0, 1) };
  const app = make(clock);
  const owner = await signup(app, 'sec-owner@example.test');
  const viewer = await signup(app, 'sec-viewer@example.test');
  const other = await signup(app, 'sec-other@example.test');
  const site = await newSite(app, owner, 'Tenant Site', 'sec-site-0002');
  const otherSite = await newSite(app, other, 'Other Site', 'sec-site-0003');
  app.store.addMember(site.id, viewer.user.id, 'viewer');
  // Body site_id pointing to another tenant must not create in that site or this site.
  const tamper = await call(app, 'POST', `/sites/${site.id}/requests`, {
    cookie: owner.cookie, csrf: owner.csrf, idem: 'sec-tamper-0001',
    body: { ...reqBody, site_id: otherSite.id },
  });
  assert.equal(tamper.status, 422);
  assert.ok(tamper.body.error.fields.site_id);
  // Body owner_id/user_id must not transfer ownership of created site.
  const spoof = await call(app, 'POST', '/sites', {
    cookie: owner.cookie, csrf: owner.csrf, idem: 'sec-spoof-0001',
    body: { name: 'Spoof Site', site_type: 'shop', owner_id: other.user.id, user_id: other.user.id },
  });
  assert.equal(spoof.status, 201);
  const spoofed = await call(app, 'GET', '/sites/' + spoof.body.site.id, { cookie: owner.cookie });
  assert.equal(spoofed.status, 200);
  const otherSees = await call(app, 'GET', '/sites/' + spoof.body.site.id, { cookie: other.cookie });
  assert.equal(otherSees.status, 404);
  // Viewer can read tasks/events but cannot create a request; no task is created.
  assert.equal((await call(app, 'GET', `/sites/${site.id}/tasks`, { cookie: viewer.cookie })).status, 200);
  const denied = await call(app, 'POST', `/sites/${site.id}/requests`, {
    cookie: viewer.cookie, csrf: viewer.csrf, idem: 'sec-viewer-0001', body: reqBody,
  });
  assert.equal(denied.status, 403);
  const list = await call(app, 'GET', `/sites/${site.id}/tasks`, { cookie: owner.cookie });
  assert.equal(list.body.data.length, 0);
  const otherList = await call(app, 'GET', `/sites/${otherSite.id}/tasks`, { cookie: other.cookie });
  assert.equal(otherList.body.data.length, 0);
});

test('CSRF required for writes and session expiry rejects access (401)', async () => {
  const clock = { t: Date.UTC(2026, 0, 1) };
  const app = make(clock);
  const u = await signup(app, 'sec-csrf@example.test');
  const site = await newSite(app, u, 'CSRF Site', 'sec-site-0004');
  // Missing or wrong CSRF token on writes is rejected before mutation.
  const noCsrf = await call(app, 'POST', `/sites/${site.id}/requests`, {
    cookie: u.cookie, idem: 'sec-no-csrf-0001', body: reqBody,
  });
  assert.equal(noCsrf.status, 403);
  const badCsrf = await call(app, 'POST', `/sites/${site.id}/requests`, {
    cookie: u.cookie, csrf: 'wrong-token', idem: 'sec-bad-csrf-0001', body: reqBody,
  });
  assert.equal(badCsrf.status, 403);
  const patchBad = await call(app, 'PATCH', `/sites/${site.id}`, {
    cookie: u.cookie, csrf: 'wrong-token', body: { name: 'nope' },
  });
  assert.equal(patchBad.status, 403);
  assert.equal((await call(app, 'GET', `/sites/${site.id}/tasks`, { cookie: u.cookie })).body.data.length, 0);
  assert.equal((await call(app, 'GET', `/sites/${site.id}`, { cookie: u.cookie })).body.site.name, 'CSRF Site');
  // Session is valid just before expiry and rejected after 24h.
  clock.t += 86400 * 1000 - 1000;
  assert.equal((await call(app, 'GET', '/sites', { cookie: u.cookie })).status, 200);
  clock.t += 2000;
  const expired = await call(app, 'GET', '/sites', { cookie: u.cookie });
  assert.equal(expired.status, 401);
  assert.equal(expired.body.error.code, 'unauthenticated');
  assert.equal((await call(app, 'GET', `/sites/${site.id}/tasks`, { cookie: u.cookie })).status, 401);
  assert.equal((await call(app, 'GET', '/auth/session', { cookie: u.cookie })).body.authenticated, false);
});

test('concurrent idempotent creates return one resource and reject key reuse with a different body', async () => {
  const clock = { t: Date.UTC(2026, 0, 1) };
  const app = make(clock);
  const u = await signup(app, 'sec-race@example.test');
  const [s1, s2] = await Promise.all([
    call(app, 'POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'sec-race-site-0001', body: { name: 'Race Site', site_type: 'shop' } }),
    call(app, 'POST', '/sites', { cookie: u.cookie, csrf: u.csrf, idem: 'sec-race-site-0001', body: { name: 'Race Site', site_type: 'shop' } }),
  ]);
  assert.equal(s1.status, 201);
  assert.equal(s2.status, 201);
  assert.equal(s1.body.site.id, s2.body.site.id);
  const sites = await call(app, 'GET', '/sites', { cookie: u.cookie });
  assert.equal(sites.body.data.length, 1);
  const site = s1.body.site;
  const [t1, t2] = await Promise.all([
    call(app, 'POST', `/sites/${site.id}/requests`, { cookie: u.cookie, csrf: u.csrf, idem: 'sec-race-task-0001', body: reqBody }),
    call(app, 'POST', `/sites/${site.id}/requests`, { cookie: u.cookie, csrf: u.csrf, idem: 'sec-race-task-0001', body: reqBody }),
  ]);
  assert.equal(t1.status, 202);
  assert.equal(t2.status, 202);
  assert.equal(t1.body.task.id, t2.body.task.id);
  const list = await call(app, 'GET', `/sites/${site.id}/tasks`, { cookie: u.cookie });
  assert.equal(list.body.data.length, 1);
  const conflict = await call(app, 'POST', `/sites/${site.id}/requests`, {
    cookie: u.cookie, csrf: u.csrf, idem: 'sec-race-task-0001',
    body: { ...reqBody, request_text: 'متن متفاوت غیرواقعی برای آزمون تضاد' },
  });
  assert.equal(conflict.status, 409);
});
