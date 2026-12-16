// Short-lived agent capability tokens + per-token/site rate limits.
// Contract: docs/website-builder-agent-site-contract.md sections 3 and 8.
// Only SHA-256 token hashes and redacted audit metadata are stored.
const enc = new TextEncoder();
const TOKEN_RE = /^[a-f0-9]{64}$/;
const SITE_REF_RE = /^site_[a-z0-9]{16}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const REASON_RE = /^[a-z][a-z0-9_.:-]{0,63}$/;
const ACTORS = new Set(['runtime', 'owner', 'system']);

export const ALLOWED_SCOPES = Object.freeze(['site:read', 'content:write', 'preview:create', 'task:progress']);
export const DEFAULT_TTL_SECONDS = 20 * 60;
export const MAX_TTL_SECONDS = 20 * 60;
export const DEFAULT_RATE_LIMIT = Object.freeze({ limit: 60, windowSeconds: 60 });
const MAX_WINDOW_SECONDS = 3600;
const MAX_LIMIT = 10000;

export class CapabilityError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message || code);
    Object.assign(this, { name: 'CapabilityError', status, code }, extra);
  }
}

const fail = (status, code, message, extra) => { throw new CapabilityError(status, code, message, extra); };
const clone = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
const hex = (buf) => [...new Uint8Array(buf)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256Hex = async (value) => hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
const randomHex = (bytes) => hex(crypto.getRandomValues(new Uint8Array(bytes)));
const toDate = (v) => {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) fail(500, 'invalid_clock', 'Invalid clock value');
  return d;
};
const iso = (v) => toDate(v).toISOString();
const checkSiteRef = (v) => {
  if (typeof v !== 'string' || !SITE_REF_RE.test(v)) fail(422, 'validation_failed', 'Invalid site_ref');
  return v;
};
const checkTaskId = (v) => {
  if (typeof v !== 'string' || !ID_RE.test(v)) fail(422, 'validation_failed', 'Invalid task_id');
  return v;
};
const checkReason = (v) => {
  if (typeof v !== 'string' || !REASON_RE.test(v)) fail(422, 'validation_failed', 'Invalid reason');
  return v;
};
const checkActor = (v) => {
  if (!ACTORS.has(v)) fail(422, 'validation_failed', 'Invalid actor type');
  return v;
};
function checkScopes(scopes) {
  if (!Array.isArray(scopes) || scopes.length === 0) fail(422, 'invalid_scope', 'At least one scope is required');
  const out = [];
  for (const s of scopes) {
    if (typeof s !== 'string' || !ALLOWED_SCOPES.includes(s)) fail(422, 'invalid_scope', 'Scope is not allowed');
    if (!out.includes(s)) out.push(s);
  }
  return out;
}
function checkLimit(rateLimit, fallback) {
  const src = rateLimit === undefined || rateLimit === null ? fallback : rateLimit;
  if (!src || typeof src !== 'object' || Array.isArray(src)) fail(422, 'invalid_rate_limit', 'Invalid rate limit');
  const limit = src.limit, windowSeconds = src.windowSeconds;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_LIMIT) fail(422, 'invalid_rate_limit', 'Invalid rate limit');
  if (!Number.isSafeInteger(windowSeconds) || windowSeconds < 1 || windowSeconds > MAX_WINDOW_SECONDS) fail(422, 'invalid_rate_limit', 'Invalid rate limit window');
  return { limit, windowSeconds };
}
const safeMeta = (siteRef, taskId) => ({
  site_ref: typeof siteRef === 'string' && SITE_REF_RE.test(siteRef) ? siteRef : null,
  task_id: typeof taskId === 'string' && ID_RE.test(taskId) ? taskId : null,
});

// Memory adapter for tests/local use. A D1 adapter must keep unique token_hash,
// atomic active-task uniqueness, atomic revoke updates, append-only audits and rate buckets.
export function createMemoryCapabilityStore({ now } = {}) {
  const tokens = new Map();
  const audits = [];
  const buckets = new Map();
  const clockMs = (v) => toDate(v ?? (typeof now === 'function' ? now() : new Date())).getTime();
  return {
    async saveToken(record) {
      if (!record || typeof record.token_hash !== 'string' || !TOKEN_RE.test(record.token_hash)) fail(500, 'invalid_record', 'Invalid token record');
      if (tokens.has(record.token_hash)) fail(409, 'conflict', 'Token already exists');
      const created = new Date(record.created_at).getTime();
      for (const row of tokens.values()) {
        if (row.site_ref === record.site_ref && row.task_id === record.task_id && !row.revoked_at && new Date(row.expires_at).getTime() > created) {
          fail(409, 'capability_conflict', 'An active capability already exists for this task.');
        }
      }
      tokens.set(record.token_hash, clone(record));
      return clone(record);
    },
    async tokenByHash(hash) { return clone(tokens.get(hash) || null); },
    async revokeToken(hash, at, meta = {}) {
      const row = tokens.get(hash);
      if (!row) return null;
      const changed = !row.revoked_at;
      if (changed) {
        row.revoked_at = iso(at);
        row.revoked_reason = meta.reason || 'manual';
        row.revoked_by = meta.actorType || 'system';
      }
      return { record: clone(row), changed };
    },
    async revokeTask(siteRef, taskId, at, meta = {}) {
      let changed = 0;
      for (const row of tokens.values()) {
        if (row.site_ref === siteRef && row.task_id === taskId && !row.revoked_at) {
          row.revoked_at = iso(at);
          row.revoked_reason = meta.reason || 'task_finished';
          row.revoked_by = meta.actorType || 'system';
          changed += 1;
        }
      }
      return changed;
    },
    async appendAudit(event) {
      audits.push(clone(event));
      return clone(event);
    },
    async listAudit() { return clone(audits); },
    async consumeRateLimit({ key, limit, windowSeconds, now: at }) {
      const t = clockMs(at);
      const windowMs = windowSeconds * 1000;
      let bucket = buckets.get(key);
      if (!bucket || t - bucket.window_start >= windowMs) {
        bucket = { window_start: t, count: 0 };
        buckets.set(key, bucket);
      }
      if (bucket.count >= limit) {
        const retry = Math.max(1, Math.ceil((bucket.window_start + windowMs - t) / 1000));
        return { allowed: false, count: bucket.count, remaining: 0, limit, retry_after_seconds: retry, reset_at: new Date(bucket.window_start + windowMs).toISOString() };
      }
      bucket.count += 1;
      return { allowed: true, count: bucket.count, remaining: limit - bucket.count, limit, retry_after_seconds: 0, reset_at: new Date(bucket.window_start + windowMs).toISOString() };
    },
  };
}

export function createCapabilityService({ store, now = () => new Date(), defaultRateLimit = DEFAULT_RATE_LIMIT, siteRateLimit = null } = {}) {
  for (const name of ['saveToken', 'tokenByHash', 'revokeToken', 'revokeTask', 'appendAudit', 'consumeRateLimit']) {
    if (!store || typeof store[name] !== 'function') fail(500, 'invalid_store', `store.${name} is required`);
  }
  const tokenLimit = checkLimit(defaultRateLimit, DEFAULT_RATE_LIMIT);
  const siteLimit = siteRateLimit === null ? null : checkLimit(siteRateLimit, DEFAULT_RATE_LIMIT);
  const clock = () => toDate(now());

  async function audit(event) {
    return store.appendAudit({
      id: crypto.randomUUID(),
      resource_type: 'agent_capability',
      actor_type: 'system',
      resource_id: null,
      ...event,
      created_at: iso(clock()),
    });
  }

  async function issue({ siteRef, taskId, scopes, ttlSeconds, nonce, rateLimit } = {}) {
    const site = checkSiteRef(siteRef);
    const task = checkTaskId(taskId);
    const scopeList = checkScopes(scopes);
    const ttl = ttlSeconds === undefined ? DEFAULT_TTL_SECONDS : ttlSeconds;
    if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > MAX_TTL_SECONDS) fail(422, 'invalid_ttl', `ttlSeconds must be an integer between 1 and ${MAX_TTL_SECONDS}`);
    const limit = checkLimit(rateLimit, tokenLimit);
    let nonceValue;
    if (nonce === undefined) nonceValue = randomHex(16);
    else if (typeof nonce === 'string' && ID_RE.test(nonce)) nonceValue = nonce;
    else fail(422, 'validation_failed', 'Invalid nonce');

    const date = clock();
    const rawToken = randomHex(32);
    const tokenHash = await sha256Hex(rawToken);
    const expiresAt = new Date(date.getTime() + ttl * 1000).toISOString();
    const id = crypto.randomUUID();
    const record = {
      id, site_ref: site, task_id: task, token_hash: tokenHash, scopes: scopeList,
      expires_at: expiresAt, revoked_at: null, nonce: nonceValue,
      created_at: iso(date), rate_limit: { ...limit },
    };
    try {
      await store.saveToken(record);
    } catch (err) {
      if (err instanceof CapabilityError) {
        await audit({ action: 'capability.issue', result: 'deny', reason_code: err.code, ...safeMeta(site, task) });
      }
      throw err;
    }
    await audit({ action: 'capability.issue', result: 'allow', reason_code: 'issued', site_ref: site, task_id: task, resource_id: id, actor_type: 'runtime' });
    return {
      token: rawToken, token_type: 'Bearer', id, site_ref: site, task_id: task,
      scopes: [...scopeList], expires_at: expiresAt, nonce: nonceValue,
      rate_limit: { ...limit },
    };
  }

  async function deny(status, code, message, meta, reason = code) {
    await audit({ action: 'capability.authorize', result: 'deny', reason_code: reason, ...safeMeta(meta.siteRef, meta.taskId), resource_id: meta.id || null });
    fail(status, code, message);
  }

  async function resolve({ token, siteRef, taskId, scope } = {}) {
    const site = checkSiteRef(siteRef);
    const task = checkTaskId(taskId);
    const meta = { siteRef: site, taskId: task };
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) await deny(401, 'unauthenticated', 'Invalid capability token.', meta, 'invalid_token');
    const hash = await sha256Hex(token);
    const record = await store.tokenByHash(hash);
    if (!record) await deny(401, 'unauthenticated', 'Invalid capability token.', meta, 'unknown_token');
    if (record.site_ref !== site || record.task_id !== task) {
      await deny(404, 'not_found', 'Capability is not valid for this resource.', meta, 'tenant_or_task_mismatch');
    }
    if (record.revoked_at) await deny(401, 'token_revoked', 'Capability token was revoked.', { ...meta, id: record.id }, 'token_revoked');
    if (!(new Date(record.expires_at).getTime() > clock().getTime())) {
      await deny(401, 'token_expired', 'Capability token expired.', { ...meta, id: record.id }, 'token_expired');
    }
    if (typeof scope !== 'string' || !ALLOWED_SCOPES.includes(scope)) {
      await deny(403, 'forbidden', 'Requested scope is not allowed.', { ...meta, id: record.id }, 'scope_not_allowed');
    }
    if (!record.scopes.includes(scope)) {
      await deny(403, 'forbidden', 'Capability does not include this scope.', { ...meta, id: record.id }, 'scope_missing');
    }
    return { record, hash, scope };
  }

  const publicContext = (record, scope, extra = {}) => ({
    id: record.id, site_ref: record.site_ref, task_id: record.task_id, scope,
    scopes: [...record.scopes], nonce: record.nonce, expires_at: record.expires_at, ...extra,
  });

  async function validate(opts = {}) {
    const { record, scope } = await resolve(opts);
    return publicContext(record, scope);
  }

  async function use(opts = {}) {
    const { record, hash, scope } = await resolve(opts);
    const date = clock();
    const tokenResult = await store.consumeRateLimit({
      key: `token:${hash}`, limit: record.rate_limit.limit,
      windowSeconds: record.rate_limit.windowSeconds, now: date,
    });
    let siteResult = null;
    if (siteLimit) {
      siteResult = await store.consumeRateLimit({
        key: `site:${record.site_ref}`, limit: siteLimit.limit,
        windowSeconds: siteLimit.windowSeconds, now: date,
      });
    }
    if (!tokenResult.allowed || (siteResult && !siteResult.allowed)) {
      const hit = !tokenResult.allowed ? tokenResult : siteResult;
      await audit({ action: 'capability.rate_limit', result: 'deny', reason_code: 'rate_limited', site_ref: record.site_ref, task_id: record.task_id, resource_id: record.id });
      fail(429, 'rate_limited', 'Rate limit exceeded. Retry later.', {
        retry_after_seconds: hit.retry_after_seconds, reset_at: hit.reset_at,
        headers: { 'Retry-After': String(hit.retry_after_seconds) },
      });
    }
    return publicContext(record, scope, {
      rate_limit: { limit: record.rate_limit.limit, windowSeconds: record.rate_limit.windowSeconds },
      remaining: tokenResult.remaining, reset_at: tokenResult.reset_at,
    });
  }

  async function revoke({ token, reason = 'manual', actorType = 'system' } = {}) {
    const why = checkReason(reason);
    const actor = checkActor(actorType);
    if (typeof token !== 'string' || !TOKEN_RE.test(token)) {
      await audit({ action: 'capability.revoke', result: 'deny', reason_code: 'invalid_token', actor_type: actor });
      fail(401, 'unauthenticated', 'Invalid capability token.');
    }
    const hash = await sha256Hex(token);
    const current = await store.tokenByHash(hash);
    if (!current) {
      await audit({ action: 'capability.revoke', result: 'deny', reason_code: 'unknown_token', actor_type: actor });
      fail(404, 'not_found', 'Capability not found.');
    }
    const result = await store.revokeToken(hash, iso(clock()), { reason: why, actorType: actor });
    const already = !result.changed;
    if (!already) {
      await audit({ action: 'capability.revoke', result: 'allow', reason_code: why, site_ref: result.record.site_ref, task_id: result.record.task_id, resource_id: result.record.id, actor_type: actor });
    }
    return {
      revoked: !already, already_revoked: already, id: result.record.id,
      site_ref: result.record.site_ref, task_id: result.record.task_id, revoked_at: result.record.revoked_at,
    };
  }

  async function revokeTask({ siteRef, taskId, reason = 'task_finished', actorType = 'system' } = {}) {
    const site = checkSiteRef(siteRef);
    const task = checkTaskId(taskId);
    const why = checkReason(reason);
    const actor = checkActor(actorType);
    const count = await store.revokeTask(site, task, iso(clock()), { reason: why, actorType: actor });
    await audit({ action: 'capability.revoke_task', result: 'allow', reason_code: why, site_ref: site, task_id: task, actor_type: actor });
    return { site_ref: site, task_id: task, revoked_count: count };
  }

  async function auditEvents() { return store.listAudit(); }

  return { issue, validate, use, revoke, revokeTask, auditEvents };
}
