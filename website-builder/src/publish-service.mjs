// Customer-approved atomic publish service for website-builder releases.
// An approval is bound to one site_id, one release_id, one version and one content hash.
// Publish swaps the active_release pointer in one atomic store operation; failures keep the old pointer.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
export const DEFAULT_APPROVAL_TTL_SECONDS = 24 * 3600;
export const MAX_APPROVAL_TTL_SECONDS = 7 * 24 * 3600;
export const PUBLISHABLE_STATES = Object.freeze(['preview_ready', 'approved']);

export class PublishError extends Error {
  constructor(status, code, message) {
    super(message || code);
    Object.assign(this, { name: 'PublishError', status, code });
  }
}
const fail = (status, code, message) => { throw new PublishError(status, code, message); };
const notFound = () => fail(404, 'not_found', 'Resource not found.');
const forbidden = () => fail(403, 'forbidden', 'Only the site owner can approve or publish.');
const checkUuid = (v, field) => {
  if (typeof v !== 'string' || !UUID_RE.test(v)) fail(400, 'invalid_request', `Invalid ${field}`);
  return v;
};
const checkId = (v, field) => {
  if (typeof v !== 'string' || !v || v.length > 128 || /[\u0000-\u001f\u007f]/.test(v)) fail(400, 'invalid_request', `Invalid ${field}`);
  return v;
};
const toDate = (v) => {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) fail(500, 'invalid_clock', 'Invalid clock value');
  return d;
};
const iso = (v) => toDate(v).toISOString();

export function createMemoryPublishStore({ releases = {}, memberships = {}, live = {} } = {}) {
  const releaseMap = new Map();
  for (const [siteId, rows] of Object.entries(releases)) releaseMap.set(siteId, rows.map(clone));
  const memberMap = new Map(Object.entries(memberships));
  const liveMap = new Map(Object.entries(live));
  const approvals = new Map();
  const deployments = [];
  const events = [];
  const findRelease = (siteId, releaseId) => (releaseMap.get(siteId) || []).find((r) => r.id === releaseId);
  return {
    deployments, events, failPublishForTest: null,
    async membership(siteId, userId) { return memberMap.get(`${siteId}|${userId}`) || null; },
    async getRelease(siteId, releaseId) { return clone(findRelease(siteId, releaseId) || null); },
    async listReleases(siteId) { return clone(releaseMap.get(siteId) || []); },
    mutateReleaseForTest(siteId, releaseId, patch) { const row = findRelease(siteId, releaseId); if (!row) fail(404, 'not_found', 'Release not found.'); Object.assign(row, clone(patch)); },
    async getLivePointer(siteId) { return liveMap.get(siteId) || null; },
    async getApproval(approvalId) { return clone(approvals.get(approvalId) || null); },
    async saveApproval(record) {
      if (approvals.has(record.approval_id)) fail(409, 'conflict', 'Approval already exists.');
      approvals.set(record.approval_id, clone(record));
      return clone(record);
    },
    async revokeApproval(approvalId, at, by) {
      const row = approvals.get(approvalId);
      if (!row || row.status !== 'active') return false;
      row.status = 'revoked';
      row.revoked_at = at;
      row.revoked_by = by;
      return true;
    },
    // Atomic compare-and-swap: revalidates approval and live pointer, then mutates all records together.
    async publishAtomic({ siteId, releaseId, approvalId, expectedLiveId, now, event }) {
      const approval = approvals.get(approvalId);
      const release = findRelease(siteId, releaseId);
      const currentLive = liveMap.get(siteId) || null;
      if (!approval || approval.site_id !== siteId || approval.release_id !== releaseId) fail(404, 'not_found', 'Approval not found.');
      if (approval.status !== 'active') fail(409, 'approval_used_or_revoked', 'Approval is not active.');
      if (!(new Date(approval.expires_at).getTime() > new Date(now).getTime())) fail(409, 'approval_expired', 'Approval has expired.');
      if (!release) fail(404, 'not_found', 'Release not found.');
      if (!PUBLISHABLE_STATES.includes(release.status)) fail(409, 'release_not_publishable', 'Release is not publishable.');
      if (release.content_hash !== approval.content_hash || release.version_no !== approval.release_version_no) {
        fail(409, 'approval_mismatch', 'Approval does not match release content or version.');
      }
      if (currentLive !== (expectedLiveId || null)) fail(409, 'concurrent_publish', 'Live pointer changed; retry with a new approval check.');
      if (currentLive === releaseId) fail(409, 'already_published', 'Release is already live.');
      const previous = currentLive ? findRelease(siteId, currentLive) : null;
      if (currentLive && !previous) fail(409, 'corrupt_pointer', 'Live pointer references a missing release.');
      if (typeof this.failPublishForTest === 'function' && this.failPublishForTest({ siteId, releaseId })) fail(500, 'publish_failed', 'Atomic publish failed.');
      // Commit point: no awaits between validation and all writes.
      const at = iso(now);
      if (previous) previous.status = 'superseded';
      release.status = 'published';
      release.published_at = at;
      liveMap.set(siteId, releaseId);
      approval.status = 'used';
      approval.used_at = at;
      const deployment = {
        deployment_id: crypto.randomUUID(), site_id: siteId, release_id: releaseId,
        previous_release_id: currentLive || null, version_no: release.version_no,
        started_at: at, active_from: at, active_to: null,
        rollback_of_release_id: null,
      };
      deployments.push(deployment);
      events.push({ ...clone(event), at });
      return {
        site_id: siteId, release_id: releaseId, version_no: release.version_no,
        previous_release_id: currentLive || null, previous_status: previous ? previous.status : null,
        deployment: clone(deployment), pointer_swapped_at: at,
      };
    },
  };
}

export function createPublishService({ store, now = () => new Date(), approvalTtlSeconds = DEFAULT_APPROVAL_TTL_SECONDS } = {}) {
  for (const name of ['membership', 'getRelease', 'getLivePointer', 'getApproval', 'saveApproval', 'revokeApproval', 'publishAtomic']) {
    if (!store || typeof store[name] !== 'function') fail(500, 'invalid_store', `store.${name} is required`);
  }
  if (!Number.isSafeInteger(approvalTtlSeconds) || approvalTtlSeconds <= 0 || approvalTtlSeconds > MAX_APPROVAL_TTL_SECONDS) {
    fail(400, 'invalid_ttl', 'approvalTtlSeconds is out of range.');
  }
  const clock = () => toDate(now());
  async function requireOwner(siteId, userId) {
    checkUuid(siteId, 'site_id'); checkId(userId, 'user_id');
    const role = await store.membership(siteId, userId);
    if (!role) throw notFound();
    if (role !== 'owner') throw forbidden();
  }
  return {
    async createApproval({ userId, siteId, releaseId, ttlSeconds } = {}) {
      await requireOwner(siteId, userId);
      checkId(releaseId, 'release_id');
      const ttl = ttlSeconds === undefined ? approvalTtlSeconds : ttlSeconds;
      if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttl > MAX_APPROVAL_TTL_SECONDS) {
        fail(400, 'invalid_ttl', 'Approval ttlSeconds is out of range.');
      }
      const release = await store.getRelease(siteId, releaseId);
      if (!release || release.site_id !== siteId) throw notFound();
      if (!PUBLISHABLE_STATES.includes(release.status)) fail(409, 'release_not_publishable', 'Release is not publishable.');
      if (typeof release.content_hash !== 'string' || !/^[a-f0-9]{64}$/.test(release.content_hash)) {
        fail(409, 'invalid_release', 'Release has no valid content hash.');
      }
      const date = clock();
      const record = {
        approval_id: crypto.randomUUID(), site_id: siteId, release_id: releaseId,
        release_version_no: release.version_no, content_hash: release.content_hash,
        approved_by: userId, approved_at: iso(date),
        expires_at: new Date(date.getTime() + ttl * 1000).toISOString(),
        status: 'active', used_at: null, revoked_at: null, revoked_by: null,
      };
      await store.saveApproval(record);
      return clone(record);
    },
    async revokeApproval({ userId, siteId, approvalId } = {}) {
      await requireOwner(siteId, userId);
      checkId(approvalId, 'approval_id');
      const approval = await store.getApproval(approvalId);
      if (!approval || approval.site_id !== siteId) throw notFound();
      const revoked = await store.revokeApproval(approvalId, iso(clock()), userId);
      return { approval_id: approvalId, site_id: siteId, revoked };
    },
    async publish({ userId, siteId, approvalId } = {}) {
      await requireOwner(siteId, userId);
      checkId(approvalId, 'approval_id');
      const date = clock();
      const approval = await store.getApproval(approvalId);
      if (!approval || approval.site_id !== siteId) throw notFound();
      if (approval.approved_by !== userId) fail(403, 'forbidden', 'Approval belongs to another approver.');
      if (approval.status === 'revoked') fail(409, 'approval_revoked', 'Approval was revoked.');
      if (approval.status === 'used') fail(409, 'already_published', 'Approval was already used to publish.');
      if (approval.status !== 'active') fail(409, 'approval_inactive', 'Approval is not active.');
      if (!(new Date(approval.expires_at).getTime() > date.getTime())) fail(409, 'approval_expired', 'Approval has expired.');
      const release = await store.getRelease(siteId, approval.release_id);
      if (!release || release.site_id !== siteId) throw notFound();
      if (!PUBLISHABLE_STATES.includes(release.status)) fail(409, 'release_not_publishable', 'Release is not publishable.');
      if (release.content_hash !== approval.content_hash || release.version_no !== approval.release_version_no) {
        fail(409, 'approval_mismatch', 'Approval does not match release content or version.');
      }
      const expectedLiveId = await store.getLivePointer(siteId);
      if (expectedLiveId === release.id) fail(409, 'already_published', 'Release is already live.');
      const result = await store.publishAtomic({
        siteId, releaseId: release.id, approvalId, expectedLiveId, now: iso(date),
        event: {
          event_type: 'release.published', site_id: siteId, release_id: release.id,
          version_no: release.version_no, approval_id: approvalId, approved_by: userId,
          previous_release_id: expectedLiveId || null, content_hash: release.content_hash,
        },
      });
      return { published: true, site_id: siteId, approval_id: approvalId, ...result };
    },
    async getLive(siteId) {
      checkUuid(siteId, 'site_id');
      const releaseId = await store.getLivePointer(siteId);
      if (!releaseId) return null;
      const release = await store.getRelease(siteId, releaseId);
      if (!release || release.site_id !== siteId) fail(409, 'corrupt_pointer', 'Live pointer is invalid.');
      return { site_id: siteId, release_id: release.id, version_no: release.version_no, content_hash: release.content_hash, status: release.status, published_at: release.published_at || null };
    },
    async getApproval({ userId, siteId, approvalId } = {}) {
      await requireOwner(siteId, userId);
      checkId(approvalId, 'approval_id');
      const approval = await store.getApproval(approvalId);
      if (!approval || approval.site_id !== siteId) throw notFound();
      return clone(approval);
    },
  };
}
