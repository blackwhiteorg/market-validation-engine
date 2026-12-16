import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WorkspaceError, PREVIEW_URL_BASE, createMemoryWorkspaceStore, createWorkspaceService,
} from '../panel/workspace.mjs';
import { createPreviewAccessService, PREVIEW_HEADERS } from '../src/preview-access.mjs';

const A = 'site-a', B = 'site-b', OWNER = 'owner', EDITOR = 'editor', VIEWER = 'viewer', OTHER = 'other';
const eq = assert.deepEqual;
const seed = () => ({
  sites: [{ id: A, name: 'فروشگاه الف', site_type: 'shop', status: 'draft' }, { id: B, name: 'سایت ب', site_type: 'corporate', status: 'active' }],
  memberships: { [`${A}|${OWNER}`]: 'owner', [`${A}|${EDITOR}`]: 'editor', [`${A}|${VIEWER}`]: 'viewer', [`${B}|${OTHER}`]: 'owner' },
  releases: { [A]: [
    { release_id: 'r1', version_no: 1, status: 'published' },
    { release_id: 'r2', version_no: 2, status: 'preview_ready' },
    { release_id: 'r3', version_no: 3, status: 'approved' },
    { release_id: 'r4', version_no: 4, status: 'working' },
  ] },
  assets: { [`${A}|r2`]: [{ path: 'css/app.css', content_type: 'text/css', body: 'body{}' }] },
});
function setup() {
  let clock = new Date('2026-12-16T05:00:00Z');
  const base = createMemoryWorkspaceStore(seed());
  const overrides = {};
  const store = {
    ...base,
    releases: async (siteId) => (await base.releases(siteId)).map((r) => (overrides[r.release_id] ? { ...r, status: overrides[r.release_id] } : r)),
  };
  const now = () => clock;
  return {
    store, base,
    workspace: createWorkspaceService({ store, now }),
    access: createPreviewAccessService({ store, now }),
    setOverride: (releaseId, status) => { if (status) overrides[releaseId] = status; },
    setNow: (v) => { clock = new Date(v); },
  };
}
const tokenOf = (link) => link.preview_url.slice(PREVIEW_URL_BASE.length);

test('workspace and preview-access share one preview issue/resolve/asset/revoke contract', async () => {
  const { workspace, access, setOverride } = setup();
  await assert.rejects(() => workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r1' }),
    (e) => e instanceof WorkspaceError && e.status === 409 && e.code === 'preview_not_ready');
  await assert.rejects(() => workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r4' }),
    (e) => e instanceof WorkspaceError && e.code === 'preview_not_ready');

  const link = await workspace.createPreviewLink({ userId: EDITOR, siteId: A, releaseId: 'r2' });
  const token = tokenOf(link);
  const wsView = await workspace.resolvePreview({ token, siteId: A });
  const sharedView = await access.resolvePreview({ token, siteId: A });
  eq(wsView, sharedView);
  eq([wsView.mode, wsView.is_public, wsView.requires_token, wsView.release_id], ['preview', false, true, 'r2']);
  eq(wsView.scopes, ['read:release', 'read:assets']);
  eq(wsView.headers, PREVIEW_HEADERS);

  const wsAsset = await workspace.resolvePreviewAsset({ token, siteId: A, assetPath: 'css/app.css' });
  const sharedAsset = await access.resolvePreviewAsset({ token, siteId: A, assetPath: 'css/app.css' });
  eq(wsAsset, sharedAsset);
  eq([wsAsset.asset_path, wsAsset.content_type, wsAsset.body, wsAsset.cacheable], ['css/app.css', 'text/css', 'body{}', false]);
  eq(wsAsset.headers['Cache-Control'], 'private, no-store, max-age=0');

  for (const svc of [workspace, access]) {
    await assert.rejects(() => svc.resolvePreview({ token, siteId: B }), (e) => e.status === 404);
    await assert.rejects(() => svc.resolvePreviewAsset({ token, siteId: B, assetPath: 'css/app.css' }), (e) => e.status === 404);
    await assert.rejects(() => svc.resolvePreviewAsset({ token, siteId: A, assetPath: 'missing.css' }), (e) => e.status === 404);
  }

  await assert.rejects(() => workspace.revokePreview({ userId: VIEWER, siteId: A, token }), (e) => e instanceof WorkspaceError && e.status === 403);
  eq(await workspace.revokePreview({ userId: OWNER, siteId: A, token }), { revoked: true, site_id: A, release_id: 'r2' });
  for (const svc of [workspace, access]) {
    await assert.rejects(() => svc.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
  }
  eq((await access.revokePreview({ userId: OWNER, siteId: A, token })).revoked, false);

  // A preview-access token also resolves and revokes through the workspace API.
  const accessLink = await access.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r3' });
  const accessToken = tokenOf(accessLink);
  eq((await workspace.resolvePreview({ token: accessToken, siteId: A })).release_id, 'r3');
  setOverride('r3', 'published');
  await assert.rejects(() => workspace.resolvePreview({ token: accessToken, siteId: A }), (e) => e.status === 404);
  await assert.rejects(() => access.resolvePreview({ token: accessToken, siteId: A }), (e) => e.status === 404);
});

test('release-wide and single revoke affect tokens from both paths; published release never resolves', async () => {
  const { workspace, access, setOverride } = setup();
  const fromWorkspace = tokenOf(await workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r2' }));
  const fromAccess = tokenOf(await access.issuePreview({ userId: EDITOR, siteId: A, releaseId: 'r2' }));

  eq((await access.revokePreview({ userId: OWNER, siteId: A, token: fromWorkspace })).revoked, true);
  await assert.rejects(() => workspace.resolvePreview({ token: fromWorkspace, siteId: A }), (e) => e.status === 404);
  eq((await workspace.revokeReleasePreviews({ userId: OWNER, siteId: A, releaseId: 'r2' })).revoked_count, 1);
  for (const svc of [workspace, access]) {
    await assert.rejects(() => svc.resolvePreview({ token: fromAccess, siteId: A }), (e) => e.status === 404);
    await assert.rejects(() => svc.resolvePreviewAsset({ token: fromAccess, siteId: A, assetPath: 'css/app.css' }), (e) => e.status === 404);
  }

  const live = tokenOf(await workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r2' }));
  assert.equal((await access.resolvePreviewAsset({ token: live, siteId: A, assetPath: 'css/app.css' })).body, 'body{}');
  setOverride('r2', 'published');
  for (const svc of [workspace, access]) {
    await assert.rejects(() => svc.resolvePreview({ token: live, siteId: A }), (e) => e.status === 404);
    await assert.rejects(() => svc.resolvePreviewAsset({ token: live, siteId: A, assetPath: 'css/app.css' }), (e) => e.status === 404);
  }
  await assert.rejects(() => workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r2' }),
    (e) => e.code === 'preview_not_ready');
});

test('workspace adapter remains compatible with legacy stores that only implement savePreview/previewByHash', async () => {
  const base = createMemoryWorkspaceStore(seed());
  const legacy = {
    ...base,
    saveToken: undefined, tokenByHash: undefined, revokeToken: undefined, revokeRelease: undefined, assets: undefined,
  };
  const workspace = createWorkspaceService({ store: legacy, now: () => new Date('2026-12-16T05:00:00Z') });
  const link = await workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r2' });
  const token = tokenOf(link);
  const view = await workspace.resolvePreview({ token, siteId: A });
  eq([view.release_id, view.scopes], ['r2', ['read:release', 'read:assets']]);
  await assert.rejects(() => workspace.createPreviewLink({ userId: OWNER, siteId: A, releaseId: 'r1' }), (e) => e.code === 'preview_not_ready');
  eq((await workspace.revokePreview({ userId: OWNER, siteId: A, token })).revoked, true);
  await assert.rejects(() => workspace.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
});
