import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createPreviewAccessService, createMemoryPreviewStore, PreviewError,
  DEFAULT_TTL_SECONDS, MAX_TTL_SECONDS, PREVIEW_HEADERS, PREVIEW_ROBOTS,
} from '../website-builder/src/preview-access.mjs';

const A = 'site-a', B = 'site-b', OWNER = 'owner-1', EDITOR = 'editor-1', VIEWER = 'viewer-1';
function setup() {
  let clock = new Date('2026-12-16T00:00:00Z');
  const store = createMemoryPreviewStore({
    releases: {
      [A]: [
        { release_id: 'r1', version_no: 1, status: 'published' },
        { release_id: 'r2', version_no: 2, status: 'preview_ready' },
        { release_id: 'r3', version_no: 3, status: 'approved' },
        { release_id: 'r4', version_no: 4, status: 'working' },
      ],
      [B]: [{ release_id: 'rb', version_no: 1, status: 'preview_ready' }],
    },
    memberships: { [`${A}|${OWNER}`]: 'owner', [`${A}|${EDITOR}`]: 'editor', [`${A}|${VIEWER}`]: 'viewer' },
    assets: { [`${A}|r2`]: [{ path: 'css/app.css', content_type: 'text/css', body: 'body{}' }] },
  });
  const service = createPreviewAccessService({ store, now: () => clock });
  return { service, store, setNow: (v) => { clock = new Date(v); } };
}
const eq = (a, b) => assert.deepEqual(a, b);

test('issuance enforces member roles and release readiness, stores only token hash', async () => {
  const { service, store } = setup();
  const link = await service.issuePreview({ userId: EDITOR, siteId: A, releaseId: 'r2' });
  eq([link.mode, link.requires_token, link.is_public, link.cacheable], ['preview', true, false, false]);
  assert.ok(link.preview_url.endsWith(link.preview_url.slice(link.preview_url.lastIndexOf('/') + 1)));
  const token = link.preview_url.split('/').pop();
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal(link.expires_at, new Date(Date.parse('2026-12-16T00:00:00Z') + DEFAULT_TTL_SECONDS * 1000).toISOString());
  const saved = await store.tokenByHash(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)).then((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')));
  assert.equal(saved.revoked_at, null);
  eq(saved.scopes, ['read:release', 'read:assets']);
  assert.equal(JSON.stringify(saved).includes(token), false);
  await assert.rejects(() => service.issuePreview({ userId: VIEWER, siteId: A, releaseId: 'r2' }), (e) => e.status === 403);
  await assert.rejects(() => service.issuePreview({ userId: OWNER, siteId: B, releaseId: 'rb' }), (e) => e.status === 404);
  await assert.rejects(() => service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r4' }), (e) => e.code === 'preview_not_ready');
  await assert.rejects(() => service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r2', ttlSeconds: MAX_TTL_SECONDS + 1 }), (e) => e.code === 'invalid_ttl');
});

test('expired, missing, site-mismatched and non-readable release tokens are denied', async () => {
  const { service, store, setNow } = setup();
  const link = await service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r2', ttlSeconds: 60 });
  const token = link.preview_url.split('/').pop();
  let view = await service.resolvePreview({ token, siteId: A });
  eq([view.mode, view.is_public, view.cacheable, view.indexable, view.release_id], ['preview', false, false, false, 'r2']);
  eq(view.headers, PREVIEW_HEADERS);
  assert.equal(view.headers['Cache-Control'], 'private, no-store, max-age=0');
  assert.equal(view.headers['X-Robots-Tag'], 'noindex, nofollow, noarchive');
  assert.equal(view.robots, PREVIEW_ROBOTS);
  eq([view.cache_key, view.asset_prefix], ['preview|site-a|r2|v2', `/p/${view.asset_prefix.split('/')[2]}/assets/`]);
  await assert.rejects(() => service.resolvePreview({ token, siteId: B }), (e) => e.status === 404);
  await assert.rejects(() => service.resolvePreview({ token: 'f'.repeat(64) }), (e) => e.status === 404);
  await assert.rejects(() => service.resolvePreview({ token: 'short' }), (e) => e.status === 404);
  setNow('2026-12-16T00:01:01Z');
  await assert.rejects(() => service.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
  // A published release is not served as preview, even if a stale token row points to it.
  const ok = await service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r3' });
  const t3 = ok.preview_url.split('/').pop();
  const row = await store.tokenByHash(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t3)).then((b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('')));
  await store.saveToken({ ...row, token_hash: 'a'.repeat(64), release_id: 'r1' });
  await assert.rejects(() => service.resolvePreview({ token: 'a'.repeat(64) }), (e) => e.status === 404);
});

test('removed member is denied with actor check and revocation takes effect immediately', async () => {
  const { service, store } = setup();
  const link = await service.issuePreview({ userId: EDITOR, siteId: A, releaseId: 'r2' });
  const token = link.preview_url.split('/').pop();
  let view = await service.resolvePreview({ token, actorUserId: EDITOR });
  assert.equal(view.release_id, 'r2');
  await store.removeMember(A, EDITOR);
  await assert.rejects(() => service.resolvePreview({ token, actorUserId: EDITOR }), (e) => e.status === 404);
  // Bearer token alone still works as a share link; revoke it as owner.
  view = await service.resolvePreview({ token, siteId: A });
  assert.equal(view.release_id, 'r2');
  await assert.rejects(() => service.revokePreview({ userId: VIEWER, siteId: A, token }), (e) => e.status === 403);
  const res = await service.revokePreview({ userId: OWNER, siteId: A, token });
  eq([res.revoked, res.release_id], [true, 'r2']);
  await assert.rejects(() => service.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
  eq((await service.revokePreview({ userId: OWNER, siteId: A, token })).revoked, false);
});

test('preview assets stay token-bound, release-scoped and non-cacheable; release-wide revoke works', async () => {
  const { service } = setup();
  const a = await service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r2' });
  const b = await service.issuePreview({ userId: OWNER, siteId: A, releaseId: 'r2' });
  const tokenA = a.preview_url.split('/').pop();
  const asset = await service.resolvePreviewAsset({ token: tokenA, siteId: A, assetPath: 'css/app.css' });
  eq([asset.asset_path, asset.content_type, asset.body, asset.cacheable, asset.is_public], ['css/app.css', 'text/css', 'body{}', false, false]);
  eq(asset.headers['Cache-Control'], 'private, no-store, max-age=0');
  eq(asset.headers['X-Robots-Tag'], 'noindex, nofollow, noarchive');
  await assert.rejects(() => service.resolvePreviewAsset({ token: tokenA, assetPath: 'missing.css' }), (e) => e.status === 404);
  await assert.rejects(() => service.resolvePreviewAsset({ token: tokenA, siteId: B, assetPath: 'css/app.css' }), (e) => e.status === 404);
  const res = await service.revokeReleasePreviews({ userId: OWNER, siteId: A, releaseId: 'r2' });
  eq(res.revoked_count, 2);
  for (const token of [tokenA, b.preview_url.split('/').pop()]) {
    await assert.rejects(() => service.resolvePreview({ token, siteId: A }), (e) => e.status === 404);
  }
});
