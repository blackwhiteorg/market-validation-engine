import test from 'node:test';
import assert from 'node:assert/strict';
import { AdapterError, createMemoryStore, createTaskAdapter, redactPublicText } from '../src/task-adapter.mjs';
const SITE_A = '00000000-0000-4000-8000-000000000001';
const SITE_B = '00000000-0000-4000-8000-000000000002';
const OWNER_A = '00000000-0000-4000-8000-000000000011';
const OWNER_B = '00000000-0000-4000-8000-000000000012';
const REF_A = 'site_a1b2c3d4e5f60718';
const REF_B = 'site_b1c2d3e4f5061728';
function setup(overrides = {}) {
  const store = createMemoryStore();
  store.setSiteRef(SITE_A, REF_A);
  store.setSiteRef(SITE_B, REF_B);
  const published = [];
  const adapter = createTaskAdapter({
    store,
    authorize: async (siteId, ownerId) => siteId === SITE_A && ownerId === OWNER_A,
    publishIssue: async (issue) => { published.push(issue); return { issue_number: 900 + published.length }; },
    ...overrides,
  });
  return { store, adapter, published };
}
const baseInput = (overrides = {}) => ({
  site_id: SITE_A, owner_id: OWNER_A, site_ref: REF_A, idempotency_key: 'req-00000001',
  project_type: 'BUILDER', role: 'builder-agent-bridge-implementer', task_key: 'builder-example-change',
  title: 'به‌روزرسانی صفحه اصلی', summary: 'تغییر خلاصه و بی‌نام صفحه اصلی سایت',
  source_text: 'متن خصوصی مشتری: با user@example.test یا 09120000000 تماس بگیرید',
  scope: ['ویرایش بخش قهرمان صفحه اصلی'], deliverables: ['به‌روزرسانی صفحه اصلی'],
  acceptance_criteria: ['صفحه اصلی بدون خطا نمایش داده شود'],
  constraints: ['هیچ داده شخصی در Issue عمومی ثبت نشود'], ...overrides,
});
test('public issue has no PII, source text, internal IDs or secrets', async () => {
  const { adapter, published, store } = setup();
  const res = await adapter.createTask(baseInput({
    title: 'اصلاح صفحه با contact@example.test',
    summary: 'خلاصه شامل https://private.example.test و token=abc123secret',
    constraints: ['بدون تماس 09120000000 یا user@example.test'],
  }));
  assert.equal(res.replayed, false);
  assert.equal(res.task.status, 'queued');
  assert.equal(res.task.issue_number, 901);
  assert.equal(published.length, 1);
  const { title, body } = res.issue;
  assert.ok(title.startsWith('[AGENT-TASK] [BUILDER] '));
  for (const text of [title, body]) for (const secret of ['user@example.test', 'contact@example.test', '09120000000', 'private.example.test', 'abc123secret', 'متن خصوصی مشتری', SITE_A, OWNER_A]) assert.ok(!text.includes(secret), secret);
  for (const part of ['## Agent role\nbuilder-agent-bridge-implementer', '## Project type\nBUILDER', '## Task key\nbuilder-example-change', '## Parent issue\n#223', 'MVE_SITE_REF: ' + REF_A, '<!-- MVE_TASK_KEY: builder-example-change -->', 'MVE_CORRELATION_ID: ' + res.task.correlation_id, '[redacted-email]', '[redacted-phone]', '[redacted-secret]']) assert.ok(body.includes(part), part);
  assert.equal(store.tasks.size, 1);
  assert.equal(store.events.length, 1);
  assert.ok(!JSON.stringify(store.events).includes('user@example.test'));
  assert.ok(!JSON.stringify(res.task).includes('متن خصوصی مشتری'));
});
test('rejects non-BUILDER type, role, key, input and cross-site access', async () => {
  const { adapter, published } = setup();
  const expectErr = async (input, status, code) => {
    await assert.rejects(adapter.createTask(input), (err) => err instanceof AdapterError && err.status === status && err.code === code);
  };
  await expectErr(baseInput({ project_type: 'MARKET' }), 422, 'validation_failed');
  await expectErr(baseInput({ role: 'market-researcher' }), 422, 'validation_failed');
  await expectErr(baseInput({ task_key: 'bad key!' }), 422, 'validation_failed');
  await expectErr(baseInput({ owner_id: OWNER_B }), 404, 'not_found');
  await expectErr(baseInput({ site_ref: REF_B }), 404, 'not_found');
  await expectErr(baseInput({ idempotency_key: 'short' }), 400, 'invalid_request');
  await expectErr(baseInput({ depends_on: ['market-thing'] }), 422, 'validation_failed');
});
test('idempotency replays one task and rejects changed body with 409', async () => {
  const { adapter, published, store } = setup();
  const first = await adapter.createTask(baseInput());
  const second = await adapter.createTask(baseInput());
  assert.equal(published.length, 1);
  assert.equal(store.tasks.size, 1);
  assert.equal(second.replayed, true);
  assert.equal(second.task.id, first.task.id);
  assert.equal(second.task.issue_number, first.task.issue_number);
  await assert.rejects(adapter.createTask(baseInput({ summary: 'خلاصه متفاوت برای همان کلید' })), (err) => err.status === 409 && err.code === 'idempotency_conflict');
  assert.equal(published.length, 1);
  assert.equal(store.tasks.size, 1);
});
test('publisher failure releases idempotency reservation for retry', async () => {
  let attempts = 0;
  const { adapter } = setup({ publishIssue: async () => { attempts += 1; if (attempts === 1) throw new Error('temporary failure'); return { issue_number: 950 }; } });
  await assert.rejects(adapter.createTask(baseInput()), (err) => err.status === 502 && err.code === 'publish_failed');
  const retry = await adapter.createTask(baseInput());
  assert.equal(retry.task.issue_number, 950);
  assert.equal(retry.replayed, false);
  assert.equal(attempts, 2);
});
test('redaction masks emails, phones, URLs, secrets and long tokens', () => {
  const out = redactPublicText('a@example.test +98 912 000 0000 https://x.example.test token=secret-value abcdefghijklmnopqrstuvwxyz0123456789', 400);
  for (const raw of ['a@example.test', '912 000 0000', 'x.example.test', 'secret-value', 'abcdefghijklmnopqrstuvwxyz0123456789']) assert.ok(!out.includes(raw), raw);
});
