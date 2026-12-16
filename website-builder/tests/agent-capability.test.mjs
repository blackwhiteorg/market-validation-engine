import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createCapabilityService, createMemoryCapabilityStore, CapabilityError,
  ALLOWED_SCOPES, DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS,
} from '../src/agent-capability.mjs';

const A = 'site_aaaaaaaaaaaaaaaa', B = 'site_bbbbbbbbbbbbbbbb', TASK = 'task-123', SCOPE = 'site:read';
const hashOf = async (token) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, '0')).join('');
};
function setup(opts = {}) {
  let clock = new Date('2026-12-16T00:00:00Z');
  const store = createMemoryCapabilityStore();
  const service = createCapabilityService({ store, now: () => clock, ...opts });
  return { service, store, setNow: (v) => { clock = new Date(v); } };
}
const rejects = (promise, status, code) => assert.rejects(promise, (err) => {
  assert.ok(err instanceof CapabilityError, err.stack);
  assert.equal(err.status, status);
  assert.equal(err.code, code);
  return true;
});

test('issuance returns a 256-bit token once, stores only token_hash, and enforces scopes/ttl', async () => {
  const { service, store } = setup();
  const issued = await service.issue({ siteRef: A, taskId: TASK, scopes: [SCOPE, 'content:write', SCOPE], nonce: 'nonce-12345678' });
  assert.match(issued.token, /^[a-f0-9]{64}$/);
  assert.equal(issued.token_type, 'Bearer');
  assert.equal(issued.site_ref, A);
  assert.equal(issued.task_id, TASK);
  assert.deepEqual(issued.scopes, [SCOPE, 'content:write']);
  assert.deepEqual(issued.rate_limit, { limit: 60, windowSeconds: 60 });
  assert.equal(issued.nonce, 'nonce-12345678');
  assert.equal(issued.expires_at, new Date(Date.parse('2026-12-16T00:00:00Z') + DEFAULT_TTL_SECONDS * 1000).toISOString());
  assert.equal(JSON.stringify(issued).includes('token_hash'), false);

  const stored = await store.tokenByHash(await hashOf(issued.token));
  assert.equal(stored.token_hash, await hashOf(issued.token));
  assert.equal(stored.id, issued.id);
  assert.equal(JSON.stringify(stored).includes(issued.token), false);
  assert.equal(await store.tokenByHash(issued.token), null);

  await rejects(service.issue({ siteRef: A, taskId: TASK, scopes: ['site:read'] }), 409, 'capability_conflict');
  await rejects(service.issue({ siteRef: B, taskId: TASK, scopes: ['site:publish'] }), 422, 'invalid_scope');
  await rejects(service.issue({ siteRef: B, taskId: TASK, scopes: ['deploy:public'] }), 422, 'invalid_scope');
  await rejects(service.issue({ siteRef: B, taskId: TASK, scopes: [] }), 422, 'invalid_scope');
  await rejects(service.issue({ siteRef: B, taskId: TASK, scopes: [SCOPE], ttlSeconds: MAX_TTL_SECONDS + 1 }), 422, 'invalid_ttl');
  await rejects(service.issue({ siteRef: B, taskId: TASK, scopes: [SCOPE], ttlSeconds: 0 }), 422, 'invalid_ttl');
  await rejects(service.issue({ siteRef: 'site_short', taskId: TASK, scopes: [SCOPE] }), 422, 'validation_failed');
  assert.deepEqual(ALLOWED_SCOPES, ['site:read', 'content:write', 'preview:create', 'task:progress']);
});

test('validation checks site, task, scope, expiry and revocation without leaking token data', async () => {
  const { service, store, setNow } = setup();
  const a = await service.issue({ siteRef: A, taskId: TASK, scopes: [SCOPE, 'task:progress'] });
  const b = await service.issue({ siteRef: B, taskId: 'task-b', scopes: [SCOPE] });
  const ctx = await service.validate({ token: a.token, siteRef: A, taskId: TASK, scope: SCOPE });
  assert.deepEqual([ctx.site_ref, ctx.task_id, ctx.scope], [A, TASK, SCOPE]);
  assert.equal(JSON.stringify(ctx).includes(a.token), false);
  assert.equal(JSON.stringify(ctx).includes(await hashOf(a.token)), false);

  await rejects(service.validate({ token: a.token, siteRef: B, taskId: TASK, scope: SCOPE }), 404, 'not_found');
  await rejects(service.validate({ token: a.token, siteRef: A, taskId: 'task-other', scope: SCOPE }), 404, 'not_found');
  await rejects(service.validate({ token: a.token, siteRef: A, taskId: TASK, scope: 'content:write' }), 403, 'forbidden');
  await rejects(service.validate({ token: a.token, siteRef: A, taskId: TASK, scope: 'site:publish' }), 403, 'forbidden');
  await rejects(service.validate({ token: 'f'.repeat(64), siteRef: A, taskId: TASK, scope: SCOPE }), 401, 'unauthenticated');
  await rejects(service.validate({ token: 'bad', siteRef: A, taskId: TASK, scope: SCOPE }), 401, 'unauthenticated');

  const revoked = await service.revoke({ token: b.token, reason: 'owner_cancelled', actorType: 'owner' });
  assert.equal(revoked.revoked, true);
  assert.equal(revoked.already_revoked, false);
  assert.equal(JSON.stringify(revoked).includes(b.token), false);
  await rejects(service.validate({ token: b.token, siteRef: B, taskId: 'task-b', scope: SCOPE }), 401, 'token_revoked');
  const again = await service.revoke({ token: b.token, reason: 'owner_cancelled', actorType: 'owner' });
  assert.equal(again.revoked, false);
  assert.equal(again.already_revoked, true);

  setNow('2026-12-16T00:20:01Z');
  await rejects(service.validate({ token: a.token, siteRef: A, taskId: TASK, scope: SCOPE }), 401, 'token_expired');

  const audits = await service.auditEvents();
  const auditJson = JSON.stringify(audits);
  for (const raw of [a.token, b.token, await hashOf(a.token), await hashOf(b.token)]) {
    assert.equal(auditJson.includes(raw), false);
  }
  assert.equal(auditJson.includes('token_hash'), false);
  assert.equal(audits.some((e) => e.action === 'capability.revoke' && e.result === 'allow' && e.reason_code === 'owner_cancelled' && e.actor_type === 'owner'), true);
  assert.equal(audits.some((e) => e.action === 'capability.authorize' && e.reason_code === 'tenant_or_task_mismatch'), true);
  assert.equal(audits.some((e) => e.action === 'capability.authorize' && e.reason_code === 'scope_missing'), true);
  assert.equal(audits.some((e) => e.reason_code === 'token_revoked'), true);
  assert.equal(audits.some((e) => e.reason_code === 'token_expired'), true);
});

test('revokeTask revokes all active capabilities of a task and records redacted audit', async () => {
  const { service } = setup();
  const first = await service.issue({ siteRef: A, taskId: TASK, scopes: [SCOPE], ttlSeconds: 60 });
  const second = await service.issue({ siteRef: A, taskId: 'task-2', scopes: [SCOPE], ttlSeconds: 60 });
  const result = await service.revokeTask({ siteRef: A, taskId: TASK, reason: 'report_submitted', actorType: 'runtime' });
  assert.deepEqual(result, { site_ref: A, task_id: TASK, revoked_count: 1 });
  await rejects(service.validate({ token: first.token, siteRef: A, taskId: TASK, scope: SCOPE }), 401, 'token_revoked');
  const ok = await service.validate({ token: second.token, siteRef: A, taskId: 'task-2', scope: SCOPE });
  assert.equal(ok.task_id, 'task-2');
  const audits = await service.auditEvents();
  assert.equal(audits.some((e) => e.action === 'capability.revoke_task' && e.reason_code === 'report_submitted' && e.site_ref === A && e.task_id === TASK), true);
  assert.equal(JSON.stringify(audits).includes(first.token), false);
  assert.equal(/([a-f0-9]{64})/.test(JSON.stringify(audits)), false);
});

test('rate limit returns a clear 429, recovers after the window, and isolates tokens/sites', async () => {
  const { service, store, setNow } = setup({ siteRateLimit: { limit: 5, windowSeconds: 60 } });
  const a = await service.issue({ siteRef: A, taskId: TASK, scopes: [SCOPE], rateLimit: { limit: 2, windowSeconds: 60 } });
  const b = await service.issue({ siteRef: A, taskId: 'task-2', scopes: [SCOPE], rateLimit: { limit: 2, windowSeconds: 60 } });
  const c = await service.issue({ siteRef: B, taskId: 'task-3', scopes: [SCOPE] });
  const use = (token, siteRef, taskId) => service.use({ token, siteRef, taskId, scope: SCOPE });

  const one = await use(a.token, A, TASK);
  assert.equal(one.remaining, 1);
  assert.equal((await use(a.token, A, TASK)).remaining, 0);
  await assert.rejects(use(a.token, A, TASK), (err) => {
    assert.equal(err.status, 429);
    assert.equal(err.code, 'rate_limited');
    assert.equal(err.retry_after_seconds, 60);
    assert.equal(err.headers['Retry-After'], '60');
    assert.equal(typeof err.reset_at, 'string');
    return true;
  });
  // Another token and another site stay independent.
  assert.equal((await use(b.token, A, 'task-2')).remaining, 1);
  assert.equal((await use(c.token, B, 'task-3')).remaining, 59);
  const audits = await service.auditEvents();
  assert.equal(audits.some((e) => e.action === 'capability.rate_limit' && e.reason_code === 'rate_limited'), true);
  assert.equal(JSON.stringify(audits).includes(a.token), false);

  setNow('2026-12-16T00:01:00Z');
  assert.equal((await use(a.token, A, TASK)).remaining, 1);
  assert.ok(store);
});

test('site-level rate limit applies across tokens and invalid config is rejected', async () => {
  const { service } = setup({ siteRateLimit: { limit: 2, windowSeconds: 30 } });
  const a = await service.issue({ siteRef: A, taskId: TASK, scopes: [SCOPE], rateLimit: { limit: 10, windowSeconds: 60 } });
  const b = await service.issue({ siteRef: A, taskId: 'task-2', scopes: [SCOPE], rateLimit: { limit: 10, windowSeconds: 60 } });
  const use = (token, taskId) => service.use({ token, siteRef: A, taskId, scope: SCOPE });
  await use(a.token, TASK);
  await use(b.token, 'task-2');
  await assert.rejects(use(a.token, TASK), (err) => err.status === 429 && err.code === 'rate_limited' && err.retry_after_seconds === 30);

  await rejects(service.issue({ siteRef: B, taskId: 'task-3', scopes: [SCOPE], rateLimit: { limit: 0, windowSeconds: 60 } }), 422, 'invalid_rate_limit');
  await rejects(service.issue({ siteRef: B, taskId: 'task-4', scopes: [SCOPE], rateLimit: { limit: 2, windowSeconds: 0 } }), 422, 'invalid_rate_limit');
  await rejects(service.revoke({ token: 'bad', reason: 'not a reason' }), 422, 'validation_failed');
  await rejects(service.revoke({ token: 'bad', reason: 'manual', actorType: 'customer' }), 422, 'validation_failed');
});
