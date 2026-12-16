// Rollback, audit trail and failure isolation for website-builder releases.
// Rollback activates a previously published healthy release atomically; failures never move the live pointer.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
export const ROLLBACK_EVENT = 'release.rollback';

export class RollbackError extends Error {
  constructor(status, code, message) {
    super(message || code);
    Object.assign(this, { name: 'RollbackError', status, code });
  }
}
const fail = (status, code, message) => { throw new RollbackError(status, code, message); };
const notFound = () => fail(404, 'not_found', 'Resource not found.');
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

// Audit reasons keep only safe facts. No emails, phones, URLs, tokens or secrets are stored.
export function redactReason(value, max = 500) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[redacted-email]')
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/\b(?:token|secret|api[_-]?key|password|passwd|authorization)\s*[:=]\s*\S+/gi, '[redacted-secret]')
    .replace(/\+?\d[\d\s\-().]{7,}\d/g, '[redacted-phone]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted-token]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function createMemoryRollbackStore({ releases = {}, memberships = {}, live = {} } = {}) {
  const releaseMap = new Map();
  for (const [siteId, rows] of Object.entries(releases)) releaseMap.set(siteId, rows.map(clone));
  const memberMap = new Map(Object.entries(memberships));
  const liveMap = new Map(Object.entries(live));
  const events = [];
  const deployments = [];
  const findRelease = (siteId, releaseId) => (releaseMap.get(siteId) || []).find((r) => r.id === releaseId);
  return {
    events, deployments, failRollbackForTest: null,
    async membership(siteId, userId) { return memberMap.get(`${siteId}|${userId}`) || null; },
    async getRelease(siteId, releaseId) { return clone(findRelease(siteId, releaseId) || null); },
    async listReleases(siteId) { return clone(releaseMap.get(siteId) || []); },
    async getLivePointer(siteId) { return liveMap.get(siteId) || null; },
    async listEvents(siteId, limit = 50) { return clone(events.filter((e) => e.site_id === siteId).slice(-limit)); },
    // Atomic compare-and-swap rollback: validates target and pointer, then mutates all records together.
    async rollbackAtomic({ siteId, targetReleaseId, expectedLiveId, actorId, reason, now, event }) {
      const currentLive = liveMap.get(siteId) || null;
      const current = currentLive ? findRelease(siteId, currentLive) : null;
      const target = findRelease(siteId, targetReleaseId);
      if (!current || !target) fail(404, 'not_found', 'Release not found.');
      if (current.site_id !== siteId || target.site_id !== siteId) fail(404, 'not_found', 'Release not found.');
      if (currentLive !== (expectedLiveId || null)) fail(409, 'concurrent_change', 'Live pointer changed; retry.');
      if (target.id === currentLive) fail(409, 'already_live', 'Target release is already live.');
      if (current.status !== 'published') fail(409, 'invalid_live_state', 'Current live release is not published.');
      if (!['superseded', 'rolled_back'].includes(target.status) || !target.published_at) {
        fail(409, 'rollback_not_allowed', 'Target must be a previously published release.');
      }
      if (typeof this.failRollbackForTest === 'function' && this.failRollbackForTest({ siteId, targetReleaseId })) {
        fail(500, 'rollback_failed', 'Atomic rollback failed.');
      }
      const at = iso(now);
      const eventId = crypto.randomUUID();
      const previousDeployment = [...deployments].reverse().find((d) => d.site_id === siteId && d.active_to === null);
      if (previousDeployment) previousDeployment.active_to = at;
      current.status = 'rolled_back';
      current.rolled_back_at = at;
      target.status = 'published';
      target.published_at = target.published_at || at;
      liveMap.set(siteId, target.id);
      const deployment = {
        deployment_id: crypto.randomUUID(), site_id: siteId, release_id: target.id,
        version_no: target.version_no, previous_release_id: currentLive,
        rollback_of_release_id: target.id, started_at: at, active_from: at, active_to: null,
      };
      deployments.push(deployment);
      const audit = {
        ...clone(event), event_id: eventId, at, site_id: siteId, actor_id: actorId,
        action: ROLLBACK_EVENT, from_release_id: currentLive, to_release_id: target.id,
        version_no: target.version_no, reason_redacted: redactReason(reason, 300),
      };
      events.push(audit);
      return {
        rolled_back: true, site_id: siteId, from_release_id: currentLive,
        to_release_id: target.id, version_no: target.version_no,
        deployment: clone(deployment), event: clone(audit),
      };
    },
  };
}

export function createRollbackService({ store, now = () => new Date() } = {}) {
  for (const name of ['membership', 'getRelease', 'listReleases', 'getLivePointer', 'listEvents', 'rollbackAtomic']) {
    if (!store || typeof store[name] !== 'function') fail(500, 'invalid_store', `store.${name} is required`);
  }
  const clock = () => toDate(now());
  async function requireOwner(siteId, userId) {
    checkUuid(siteId, 'site_id'); checkId(userId, 'user_id');
    const role = await store.membership(siteId, userId);
    if (!role) throw notFound();
    if (role !== 'owner') fail(403, 'forbidden', 'Only the site owner can rollback or read audit events.');
  }
  return {
    async rollback({ userId, siteId, releaseId, reason, expectedLiveId } = {}) {
      await requireOwner(siteId, userId);
      checkId(releaseId, 'release_id');
      const cleanReason = redactReason(reason, 300);
      if (cleanReason.length < 3) fail(400, 'invalid_request', 'A short rollback reason is required.');
      if (expectedLiveId !== undefined) checkId(expectedLiveId, 'expected_live_id');
      const date = clock();
      const currentLiveId = await store.getLivePointer(siteId);
      if (!currentLiveId) fail(409, 'no_live_release', 'Site has no live release to roll back.');
      const expected = expectedLiveId === undefined ? currentLiveId : expectedLiveId;
      if (currentLiveId !== expected) fail(409, 'concurrent_change', 'Live pointer changed; retry.');
      const target = await store.getRelease(siteId, releaseId);
      if (!target || target.site_id !== siteId) throw notFound();
      if (target.id === currentLiveId) fail(409, 'already_live', 'Target release is already live.');
      const result = await store.rollbackAtomic({
        siteId, targetReleaseId: releaseId, expectedLiveId: expected,
        actorId: userId, reason, now: iso(date),
        event: { actor_id: userId, source: 'panel' },
      });
      return result;
    },
    async getLive(siteId) {
      checkUuid(siteId, 'site_id');
      const releaseId = await store.getLivePointer(siteId);
      if (!releaseId) return null;
      const release = await store.getRelease(siteId, releaseId);
      if (!release || release.site_id !== siteId) fail(409, 'corrupt_pointer', 'Live pointer is invalid.');
      return { site_id: siteId, release_id: release.id, version_no: release.version_no, status: release.status, published_at: release.published_at || null };
    },
    async listAudit({ userId, siteId, limit = 50 } = {}) {
      await requireOwner(siteId, userId);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) fail(400, 'invalid_request', 'Invalid limit.');
      const rows = await store.listEvents(siteId, limit);
      return rows.map((e) => ({
        event_id: e.event_id, site_id: e.site_id, actor_id: e.actor_id, action: e.action,
        from_release_id: e.from_release_id, to_release_id: e.to_release_id,
        version_no: e.version_no, reason_redacted: e.reason_redacted, at: e.at,
      }));
    },
  };
}
