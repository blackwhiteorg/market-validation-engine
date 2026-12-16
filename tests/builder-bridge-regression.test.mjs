import test from 'node:test';
import assert from 'node:assert/strict';
import { AdapterError, createMemoryStore, createTaskAdapter, redactPublicText } from '../website-builder/src/task-adapter.mjs';

const SITE_A = '00000000-0000-4000-8000-0000000000a1';
const SITE_B = '00000000-0000-4000-8000-0000000000b2';
const OWNER = '00000000-0000-4000-8000-0000000000c3';
const OTHER = '00000000-0000-4000-8000-0000000000d4';
const REF_A = 'site_aaaaaaaaaaaaaaaa';
const REF_B = 'site_bbbbbbbbbbbbbbbb';

function setup({ publishIssue } = {}) {
  const store = createMemoryStore();
  store.setSiteRef(SITE_A, REF_A);
  store.setSiteRef(SITE_B, REF_B);
  const published = [];
  let seq = 900;
  const adapter = createTaskAdapter({
    store,
    authorize: async (siteId, ownerId) => siteId === SITE_A && ownerId === OWNER,
    publishIssue: publishIssue || (async (issue) => { published.push(issue); seq += 1; return { issue_number: seq, html_url: `https://example.invalid/issues/${seq}` }; }),
    now: () => new Date('2026-12-16T16:00:00.000Z'),
  });
  return { adapter, store, published };
}
const baseInput = (over = {}) => ({
  site_id: SITE_A, owner_id: OWNER, site_ref: REF_A,
  idempotency_key: 'req-20261216-0001', project_type: 'BUILDER',
  role: 'builder-content-editor', task_key: 'builder-edit-home-hero',
  title: 'ویرایش هیرو صفحه خانه', summary: 'به‌روزرسانی عنوان و تصویر هیرو طبق درخواست مشتری',
  source_text: 'متن خصوصی مشتری: با user@example.test یا 09121234567 تماس بگیرید token=secret-abc',
  parent_issue: 223, depends_on: ['builder-release-customer-approval-atomic-publish'],
  scope: ['ویرایش بخش هیرو در صفحه خانه', 'تماس: user@example.test'],
  deliverables: ['نسخه پیش‌نمایش هیرو'],
  acceptance_criteria: ['عنوان تازه در پیش‌نمایش دیده شود'],
  constraints: ['انتشار عمومی ممنوع'],
  ...over,
});

test('BUILDER request becomes a scoped issue; raw source text and PII never leak', async () => {
  const { adapter, store, published } = setup();
  const res = await adapter.createTask(baseInput());
  assert.equal(published.length, 1);
  assert.equal(store.tasks.size, 1);
  const body = res.issue.body;
  for (const part of ['## Agent role', 'builder-content-editor', '## Project type', 'BUILDER', '## Task key', 'builder-edit-home-hero', 'MVE_SITE_REF: site_aaaaaaaaaaaaaaaa', 'MVE_CORRELATION_ID: ' + res.task.correlation_id, '## Depends on Task Keys', 'builder-release-customer-approval-atomic-publish']) {
    assert.ok(body.includes(part), part);
  }
  for (const secret of ['متن خصوصی مشتری', 'user@example.test', '09121234567', 'secret-abc', OWNER]) {
    assert.equal(body.includes(secret), false, secret);
  }
  assert.ok(body.includes('[redacted-email]'));
  assert.equal(res.task.status, 'queued');
  assert.equal(res.task.issue_number, 901);
  const events = JSON.stringify(store.events);
  assert.ok(events.includes('task_queued'));
  for (const secret of ['متن خصوصی مشتری', 'user@example.test', '09121234567', 'secret-abc', OWNER]) {
    assert.equal(events.includes(secret), false, secret);
  }
});

test('retry, concurrent reservation and idempotency conflicts follow the contract', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let firstClaimed;
  const claimed = new Promise((resolve) => { firstClaimed = resolve; });
  const { adapter, store, published } = setup({
    publishIssue: async (issue) => {
      await gate;
      published.push(issue);
      return { issue_number: 777 };
    },
  });
  // Wait for the first request to own the idempotency reservation before
  // sending the duplicate. Otherwise SHA-256 resolution order decides which
  // request wins and the loser rejects `pending` as an unhandled rejection.
  const claimIdempotency = store.claimIdempotency.bind(store);
  store.claimIdempotency = async (siteId, key, requestHash) => {
    const result = await claimIdempotency(siteId, key, requestHash);
    if (result.state === 'created') firstClaimed();
    return result;
  };
  const pending = adapter.createTask(baseInput());
  await claimed;
  await assert.rejects(() => adapter.createTask(baseInput()), (e) => e instanceof AdapterError && e.status === 409 && e.code === 'conflict');
  release();
  const first = await pending;
  assert.equal(first.task.issue_number, 777);
  const replay = await adapter.createTask(baseInput());
  assert.equal(replay.replayed, true);
  assert.equal(replay.task.id, first.task.id);
  assert.equal(published.length, 1);
  assert.equal(store.tasks.size, 1);
  await assert.rejects(() => adapter.createTask(baseInput({ summary: 'خلاصه متفاوت برای همان کلید' })), (e) => e.status === 409 && e.code === 'idempotency_conflict');
  // Temporary publisher failure releases the reservation so a retry succeeds with one issue.
  let attempts = 0;
  const s2 = setup({ publishIssue: async (issue) => { attempts += 1; if (attempts === 1) throw new Error('gateway 503'); return { issue_number: 888 }; } });
  await assert.rejects(() => s2.adapter.createTask(baseInput({ idempotency_key: 'req-retry-0001' })), (e) => e.status === 502 && e.code === 'publish_failed');
  const retried = await s2.adapter.createTask(baseInput({ idempotency_key: 'req-retry-0001' }));
  assert.equal(retried.task.issue_number, 888);
  assert.equal(retried.replayed, false);
  assert.equal(attempts, 2);
  assert.equal(s2.store.tasks.size, 1);
});

test('cross-site and MARKET scope stay separated from BUILDER adapter', async () => {
  const { adapter, published } = setup();
  await assert.rejects(() => adapter.createTask(baseInput({ site_id: SITE_B, site_ref: REF_B })), (e) => e.status === 404);
  await assert.rejects(() => adapter.createTask(baseInput({ owner_id: OTHER })), (e) => e.status === 404);
  await assert.rejects(() => adapter.createTask(baseInput({ site_ref: REF_B })), (e) => e.status === 404);
  // Product adapter rejects MARKET inputs; MARKET tasks use the shared backlog/Gateway path, not this adapter.
  await assert.rejects(() => adapter.createTask(baseInput({ project_type: 'MARKET' })), (e) => e.status === 422 && e.code === 'validation_failed');
  await assert.rejects(() => adapter.createTask(baseInput({ role: 'market-researcher' })), (e) => e.status === 422);
  // MARKET-looking dependency keys are rejected so namespaces cannot mix.
  await assert.rejects(() => adapter.createTask(baseInput({ depends_on: ['market-customer-interviews'] })), (e) => e.status === 422);
  assert.equal(published.length, 0);
});

test('redaction is applied to every public field and long tokens are masked', () => {
  const out = redactPublicText('خلاصه: a@example.test +98 912 000 0000 https://x.example.test token=secret-value abc123def456ghi789jkl012mno345pqr678stu', 500);
  for (const raw of ['a@example.test', '912 000 0000', 'x.example.test', 'secret-value', 'abc123def456ghi789jkl012mno345pqr678stu']) assert.equal(out.includes(raw), false, raw);
  assert.ok(out.includes('[redacted-email]'));
  assert.ok(out.includes('[redacted-phone]'));
  assert.ok(out.includes('[redacted-url]'));
  assert.ok(out.includes('[redacted-secret]'));
  assert.ok(out.includes('[redacted-token]'));
});
