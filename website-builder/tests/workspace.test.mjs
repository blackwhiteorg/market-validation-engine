import test from 'node:test';
import assert from 'node:assert/strict';
import { ApprovalRequiredError, PREVIEW_URL_BASE, WorkspaceError, createMemoryWorkspaceStore, createWorkspaceService } from '../panel/workspace.mjs';
const A = 'site-a', B = 'site-b', OWNER = 'owner', EDITOR = 'editor', VIEWER = 'viewer', OTHER = 'other';
const eq = assert.deepEqual;
const seed = () => ({
  sites: [{ id: A, name: 'فروشگاه الف', site_type: 'shop', status: 'draft' }, { id: B, name: 'سایت ب', site_type: 'corporate', status: 'active' }],
  memberships: { [`${A}|${OWNER}`]: 'owner', [`${A}|${EDITOR}`]: 'editor', [`${A}|${VIEWER}`]: 'viewer', [`${B}|${OTHER}`]: 'owner' },
  settings: { [A]: { title: 'فروشگاه الف', phone_note: 'نمایشی', api_key: 'must-not-leak' } },
  pages: { [A]: [{ id: 'p2', slug: 'contact', title: 'تماس', status: 'published', order: 2 }, { id: 'p1', slug: 'home', title: 'خانه', status: 'published', order: 1 }] },
  releases: { [A]: [
    { release_id: 'r1', version_no: 1, status: 'published', published_at: '2026-12-10T10:00:00Z', content_hash: 'h1', snapshot_json: { secret: 'no' } },
    { release_id: 'r2', version_no: 2, status: 'preview_ready', content_hash: 'h2', preview_token_hash: 'hash-only' },
    { release_id: 'r3', version_no: 3, status: 'approved', content_hash: 'h3', approved_content_hash: 'h3' },
  ] },
});
function setup() {
  let clock = new Date('2026-12-16T05:00:00Z');
  const store = createMemoryWorkspaceStore(seed());
  return { store, service: createWorkspaceService({ store, now: () => clock }), setNow: (v) => { clock = new Date(v); } };
}

test('users see only member sites and foreign access is a generic 404', async () => {
  const { service } = setup();
  eq((await service.listSites(OWNER)).map((s) => s.id), [A]);
  eq((await service.getWorkspace({ userId: OWNER, siteId: A })).site.id, A);
  await assert.rejects(() => service.getWorkspace({ userId: OWNER, siteId: B }), (e) => e instanceof WorkspaceError && e.status === 404 && e.code === 'not_found');
});

test('workspace separates preview from public, sorts nav and filters sensitive settings', async () => {
  const { service } = setup();
  const w = await service.getWorkspace({ userId: VIEWER, siteId: A });
  eq([w.public_release.release_id, w.public_release.is_public, w.public_release.requires_token], ['r1', true, false]);
  eq([w.preview_release.release_id, w.preview_release.mode, w.preview_release.requires_token, w.preview_release.is_public], ['r3', 'preview', true, false]);
  eq(w.history.map((r) => [r.version_no, r.mode]), [[3, 'preview'], [2, 'preview'], [1, 'public']]);
  eq(w.pages.map((p) => p.slug), ['home', 'contact']);
  eq(w.settings.values, { title: 'فروشگاه الف', phone_note: 'نمایشی' });
  const dump = JSON.stringify(w);
  for (const hidden of ['api_key', 'must-not-leak', 'preview_token_hash']) assert.equal(dump.includes(hidden), false, hidden);
});

test('private preview links require editor role, expire and stay site-bound', async () => {
  const { service, setNow } = setup();
  for (const [user, status] of [[VIEWER, 403], [OTHER, 404]]) {
    await assert.rejects(() => service.createPreviewLink({ userId: user, siteId: A, releaseId: 'r2' }), (e) => e.status === status);
  }
  await assert.rejects(() => service.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r1' }), (e) => e.code === 'preview_not_ready');
  const link = await service.createPreviewLink({ userId: EDITOR, siteId: A, releaseId: 'r2' });
  eq([link.mode, link.requires_token, link.release_id, link.expires_at], ['preview', true, 'r2', '2026-12-18T05:00:00.000Z']);
  assert.ok(link.preview_url.startsWith(PREVIEW_URL_BASE));
  const token = link.preview_url.slice(PREVIEW_URL_BASE.length);
  assert.match(token, /^[a-f0-9]{64}$/);
  const resolved = await service.resolvePreview({ token, siteId: A });
  eq([resolved.mode, resolved.release_id, resolved.requires_token], ['preview', 'r2', true]);
  await assert.rejects(() => service.resolvePreview({ token, siteId: B }), (e) => e.status === 404);
  await assert.rejects(() => service.resolvePreview({ token: '0'.repeat(64) }), (e) => e.status === 404);
  setNow('2026-12-18T05:00:01Z');
  await assert.rejects(() => service.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
});

test('publish and rollback require explicit owner approval and never auto-execute', async () => {
  const { service, store } = setup();
  for (const [user, status] of [[EDITOR, 403], [VIEWER, 403], [OTHER, 404]]) {
    await assert.rejects(() => service.preparePublishRequest({ userId: user, siteId: A, releaseId: 'r3', approved: true }), (e) => e.status === status);
  }
  await assert.rejects(() => service.preparePublishRequest({ userId: OWNER, siteId: A, releaseId: 'r3' }), ApprovalRequiredError);
  await assert.rejects(() => service.preparePublishRequest({ userId: OWNER, siteId: A, releaseId: 'r2', approved: true }), (e) => e.code === 'release_not_approved');
  const pub = await service.preparePublishRequest({ userId: OWNER, siteId: A, releaseId: 'r3', approved: true });
  eq([pub.type, pub.release_id, pub.approved, pub.auto_execute], ['publish_request', 'r3', true, false]);
  eq((await store.releases(A)).find((r) => r.release_id === 'r3').status, 'approved');
  eq([typeof service.publish, typeof service.activate], ['undefined', 'undefined']);
  await assert.rejects(() => service.prepareRollbackRequest({ userId: OWNER, siteId: A, releaseId: 'r1', approved: true }), (e) => e.code === 'rollback_not_allowed');
  const rbStore = createMemoryWorkspaceStore({
    sites: [{ id: 's', name: 'S', site_type: 'corporate', status: 'active' }],
    memberships: { 's|o': 'owner', 's|e': 'editor' },
    releases: { s: [{ release_id: 'v1', version_no: 1, status: 'superseded', published_at: '2026-12-01T00:00:00Z' }, { release_id: 'v3', version_no: 3, status: 'approved' }] },
  });
  const svc = createWorkspaceService({ store: rbStore });
  await assert.rejects(() => svc.prepareRollbackRequest({ userId: 'e', siteId: 's', releaseId: 'v1', approved: true }), (e) => e.status === 403);
  await assert.rejects(() => svc.prepareRollbackRequest({ userId: 'o', siteId: 's', releaseId: 'v1' }), ApprovalRequiredError);
  await assert.rejects(() => svc.prepareRollbackRequest({ userId: 'o', siteId: 's', releaseId: 'v3', approved: true }), (e) => e.code === 'rollback_not_allowed');
  const rb = await svc.prepareRollbackRequest({ userId: 'o', siteId: 's', releaseId: 'v1', approved: true });
  eq([rb.type, rb.release_id, rb.approved, rb.auto_execute], ['rollback_request', 'v1', true, false]);
});
