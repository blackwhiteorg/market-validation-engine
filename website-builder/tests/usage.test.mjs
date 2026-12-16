import test from 'node:test';
import assert from 'node:assert/strict';
import { GIB, PLAN_LIMITS, QuotaExceededError, IdempotencyConflictError, UsageValidationError, createMemoryUsageAdapter, createUsageService } from '../src/usage.mjs';
const A = '00000000-0000-4000-8000-000000000001', B = '00000000-0000-4000-8000-000000000002';
const setup = () => { let clock = new Date('2026-12-16T05:00:00Z'); return { service: createUsageService({ adapter: createMemoryUsageAdapter(), now: () => clock }), setNow: (v) => { clock = new Date(v); } }; };
const eq = assert.deepEqual;

test('plan caps match economics and activation needs no payment dependency', async () => {
  eq([PLAN_LIMITS.trial.agent_requests, PLAN_LIMITS.starter.pages, PLAN_LIMITS.business.agent_requests], [20, 10, 800]);
  const { service } = setup();
  await service.setSitePlan(A, 'starter');
  const s = await service.getSummary(A);
  eq([s.plan_id, s.period_key, s.metrics.agent_requests.limit, s.metrics.media_bytes.limit], ['starter', '2026-12', 60, 3 * GIB]);
});

test('usage is isolated by site_id and quota errors expose clear details', async () => {
  const { service } = setup();
  await service.setSitePlan(A, 'trial');
  await service.consume(A, 'agent_requests', 20);
  const a = await service.getSummary(A), b = await service.getSummary(B);
  eq([a.metrics.agent_requests.state, b.metrics.agent_requests.used], ['exhausted', 0]);
  await assert.rejects(() => service.consume(A, 'agent_requests', 1), (err) => {
    assert.ok(err instanceof QuotaExceededError);
    eq([err.status, err.code, err.details.site_id, err.details.used, err.details.limit], [429, 'quota_exceeded', A, 20, 20]);
    assert.match(err.toJSON().error.message, /Upgrade/);
    return true;
  });
  assert.equal((await service.consume(B, 'agent_requests', 1)).site_id, B);
  const ea = await service.listEvents(A), eb = await service.listEvents(B);
  eq([ea.length, eb.length, ea[0].site_id], [1, 1, A]);
});

test('quota blocks partial increments and warns at 80 percent', async () => {
  const { service } = setup();
  const first = await service.consume(A, 'agent_requests', 19);
  eq([first.state, first.remaining], ['warning', 1]);
  await assert.rejects(() => service.consume(A, 'agent_requests', 2), (err) => {
    assert.ok(err instanceof QuotaExceededError);
    eq([err.details.used, err.details.remaining, err.details.requested, err.details.retry_after_seconds], [19, 1, 2, null]);
    return true;
  });
  assert.equal((await service.getSummary(A)).metrics.agent_requests.used, 19);
  assert.equal((await service.consume(A, 'agent_requests', 1)).state, 'exhausted');
  await assert.rejects(() => service.consume(A, 'agent_requests', 1), QuotaExceededError);
});

test('runtime-configurable caps cover storage, media, builds and worker requests', async () => {
  const { service } = setup();
  service.definePlan('pilot', { agent_requests: 2, pages: 2, media_bytes: 1024, storage_bytes: 2048, builds: 1, worker_requests: 10 });
  await service.setSitePlan(A, 'pilot');
  for (const [metric, qty] of [['pages', 2], ['media_bytes', 1024], ['storage_bytes', 2048], ['builds', 1], ['worker_requests', 10]]) {
    await service.consume(A, metric, qty);
    await assert.rejects(() => service.consume(A, metric, 1), QuotaExceededError, metric);
    assert.equal((await service.getSummary(A)).metrics[metric].state, 'exhausted', metric);
  }
  service.definePlan('starter', { pages: 2 });
  await service.setSitePlan(B, 'starter');
  const st = await service.getSummary(B);
  eq([st.metrics.pages.limit, st.metrics.agent_requests.limit], [2, 60]);
});

test('idempotency prevents double charging and raw keys never enter metrics', async () => {
  const { service } = setup();
  const rawKey = 'customer-a@example.test token=abc123secret';
  const first = await service.consume(A, 'agent_requests', 1, { idempotencyKey: rawKey });
  const second = await service.consume(A, 'agent_requests', 1, { idempotencyKey: rawKey });
  eq([first.used, second.used, second.duplicate], [1, 1, true]);
  assert.equal((await service.getSummary(A)).metrics.agent_requests.used, 1);
  await assert.rejects(() => service.consume(A, 'agent_requests', 2, { idempotencyKey: rawKey }), (err) => {
    assert.ok(err instanceof IdempotencyConflictError);
    eq([err.status, err.code], [409, 'idempotency_conflict']);
    return true;
  });
  const events = await service.listEvents(A);
  assert.equal(events.length, 1);
  const dump = JSON.stringify({ events, summary: await service.getSummary(A) });
  for (const needle of [rawKey, 'example.test', 'abc123secret']) assert.equal(dump.includes(needle), false);
});

test('monthly periods reset, retry-after is bounded and invalid inputs are rejected', async () => {
  const { service, setNow } = setup();
  service.definePlan('tiny', { agent_requests: 1 });
  await service.setSitePlan(A, 'tiny');
  await service.consume(A, 'agent_requests', 1);
  await assert.rejects(() => service.consume(A, 'agent_requests', 1), (err) => {
    assert.ok(err instanceof QuotaExceededError);
    assert.ok(err.details.retry_after_seconds > 0 && err.details.retry_after_seconds <= 31 * 86400);
    return true;
  });
  setNow('2027-01-01T00:00:00Z');
  assert.equal((await service.getSummary(A)).metrics.agent_requests.used, 0);
  assert.equal((await service.consume(A, 'agent_requests', 1)).used, 1);
  for (const call of [() => service.consume(A, 'email', 1), () => service.setSitePlan(A, 'missing'), () => service.consume(A, 'pages', 1, { idempotencyKey: 'short' })]) await assert.rejects(call, UsageValidationError);
  assert.throws(() => service.definePlan('Bad Plan', { pages: 1 }), UsageValidationError);
});
