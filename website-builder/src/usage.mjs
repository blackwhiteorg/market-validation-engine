// Usage metering and quota enforcement for website-builder.
// Caps follow docs/website-builder-plans-economics.md; D1/Workers adapter must be atomic and hash keys.
const GIB = 1024 ** 3;
const enc = new TextEncoder();
export { GIB };
export const WARN_RATIO = 0.8;
export const METERED_METRICS = Object.freeze([
  'agent_requests', 'worker_requests', 'storage_bytes', 'media_bytes', 'pages', 'builds',
]);
export const PLAN_LIMITS = Object.freeze({
  trial: Object.freeze({ period: 'trial', agent_requests: 20, pages: 5, media_bytes: 1 * GIB }),
  starter: Object.freeze({ period: 'month', agent_requests: 60, pages: 10, media_bytes: 3 * GIB }),
  pro: Object.freeze({ period: 'month', agent_requests: 250, pages: 40, media_bytes: 10 * GIB }),
  business: Object.freeze({ period: 'month', agent_requests: 800, pages: 120, media_bytes: 30 * GIB }),
});
export class UsageValidationError extends Error {
  constructor(field, message) {
    super(message || `Invalid ${field}`);
    Object.assign(this, { name: 'UsageValidationError', status: 400, code: 'invalid_request', field });
  }
}
export class QuotaExceededError extends Error {
  constructor({ siteId, planId, metric, limit, used, requested, retryAfterSeconds }) {
    super(`Quota exceeded for ${metric} on this site: used ${used} of ${limit}, requested ${requested}. Upgrade the plan or wait for the next period.`);
    this.name = 'QuotaExceededError';
    this.status = 429;
    this.code = 'quota_exceeded';
    this.details = {
      site_id: siteId, plan_id: planId, metric, limit, used, requested,
      remaining: Math.max(0, limit - used), retry_after_seconds: retryAfterSeconds,
    };
  }
  toJSON() { return { error: { code: this.code, message: this.message, details: this.details } }; }
}
export class IdempotencyConflictError extends Error {
  constructor() {
    super('Idempotency key was already used with a different usage payload.');
    Object.assign(this, { name: 'IdempotencyConflictError', status: 409, code: 'idempotency_conflict' });
  }
}
const metricSet = new Set(METERED_METRICS);
const toDate = (v) => {
  const d = v instanceof Date ? new Date(v.getTime()) : new Date(v);
  if (Number.isNaN(d.getTime())) throw new UsageValidationError('now', 'now must be a valid date');
  return d;
};
const iso = (v) => toDate(v).toISOString();
const checkSite = (v) => {
  if (typeof v !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(v)) throw new UsageValidationError('site_id');
  return v;
};
const checkMetric = (v) => {
  if (!metricSet.has(v)) throw new UsageValidationError('metric', 'Unknown usage metric');
  return v;
};
const checkQty = (v) => {
  if (!Number.isSafeInteger(v) || v <= 0 || v > 1e12) throw new UsageValidationError('quantity', 'quantity must be a positive safe integer');
  return v;
};
const checkPlanId = (v) => {
  if (typeof v !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(v)) throw new UsageValidationError('plan_id');
  return v;
};
function checkLimits(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new UsageValidationError('limits');
  const out = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!metricSet.has(key)) throw new UsageValidationError('limits', `Unknown limit metric: ${key}`);
    if (value !== null && (!Number.isSafeInteger(value) || value < 0)) throw new UsageValidationError('limits', `Limit for ${key} must be a non-negative integer or null`);
    out[key] = value;
  }
  if (!Object.keys(out).length) throw new UsageValidationError('limits', 'At least one limit is required');
  return out;
}
const checkPeriod = (v) => {
  if (v !== 'trial' && v !== 'month') throw new UsageValidationError('period', 'period must be trial or month');
  return v;
};
const periodKey = (plan, date) => plan.period === 'trial' ? 'trial' : `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
function retryAfter(plan, date) {
  if (plan.period === 'trial') return null;
  return Math.max(1, Math.ceil((Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1) - date.getTime()) / 1000));
}
function metricView(metric, used, limit, warnRatio) {
  const remaining = limit === null ? null : Math.max(0, limit - used);
  const state = limit === null ? 'unlimited' : used >= limit ? 'exhausted' : used >= limit * warnRatio ? 'warning' : 'ok';
  return { metric, used, limit, remaining, state };
}
async function sha256Hex(value) {
  const bits = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return [...new Uint8Array(bits)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

// In-memory adapter for tests/local use; D1 adapter must preserve the same atomic contract.
export function createMemoryUsageAdapter() {
  const sitePlans = new Map(), counters = new Map(), idem = new Map(), events = [];
  const ckey = (s, m, p) => `${s}|${m}|${p}`;
  const clone = (v) => (v ? { ...v } : null);
  return {
    async getSitePlan(s) { return clone(sitePlans.get(s)); },
    async setSitePlan(s, plan) { sitePlans.set(s, clone(plan)); },
    async getUsage(s, m, p) { return counters.get(ckey(s, m, p)) || 0; },
    async incrementUsage({ siteId, metric, periodKey: p, delta, limit, keyHash, fingerprint, occurredAt }) {
      const id = ckey(siteId, metric, p), used = counters.get(id) || 0;
      const keyId = keyHash ? `${siteId}|${p}|${keyHash}` : null;
      if (keyId && idem.has(keyId)) {
        const seen = idem.get(keyId);
        return seen.fingerprint === fingerprint ? { used, duplicate: true, event: clone(seen.event) } : { conflict: true, used };
      }
      if (limit !== null && used + delta > limit) return { exceeded: true, used };
      const event = { event_id: crypto.randomUUID(), site_id: siteId, metric, quantity: delta, period_key: p, occurred_at: iso(occurredAt) };
      counters.set(id, used + delta);
      events.push(event);
      if (keyId) idem.set(keyId, { fingerprint, event: clone(event) });
      return { used: used + delta, duplicate: false, event: clone(event) };
    },
    async listEvents(s, limit = 50) { return events.filter((e) => e.site_id === s).slice(-limit).map(clone); },
  };
}

export function createUsageService({ adapter = createMemoryUsageAdapter(), now = () => new Date(), plans = PLAN_LIMITS, warnRatio = WARN_RATIO } = {}) {
  for (const name of ['getSitePlan', 'setSitePlan', 'getUsage', 'incrementUsage', 'listEvents']) {
    if (!adapter || typeof adapter[name] !== 'function') throw new UsageValidationError('adapter', `adapter.${name} is required`);
  }
  if (!Number.isFinite(warnRatio) || warnRatio <= 0 || warnRatio > 1) throw new UsageValidationError('warnRatio');
  const configured = new Map();
  for (const [id, raw] of Object.entries(plans)) {
    const { period = 'month', ...limits } = raw;
    configured.set(checkPlanId(id), { period: checkPeriod(period), limits: checkLimits(limits) });
  }
  if (!configured.size) throw new UsageValidationError('plans', 'At least one plan is required');
  const nowDate = () => toDate(now());
  const clonePlan = (p) => ({ period: p.period, limits: { ...p.limits } });
  const resolve = async (siteId) => {
    const record = await adapter.getSitePlan(siteId);
    const planId = record?.plan_id || 'trial';
    const plan = configured.get(planId);
    if (!plan) throw new UsageValidationError('plan_id', 'Site plan is not configured');
    return { planId, plan };
  };
  return {
    definePlan(planId, patch, { period } = {}) {
      checkPlanId(planId);
      const limits = checkLimits(patch), existing = configured.get(planId);
      const planPeriod = checkPeriod(period ?? existing?.period ?? 'month');
      configured.set(planId, { period: planPeriod, limits: { ...existing?.limits, ...limits } });
      return clonePlan(configured.get(planId));
    },
    async setSitePlan(siteId, planId, { activatedAt } = {}) {
      checkSite(siteId); checkPlanId(planId);
      if (!configured.has(planId)) throw new UsageValidationError('plan_id', 'Unknown plan');
      const at = iso(activatedAt ?? nowDate());
      await adapter.setSitePlan(siteId, { plan_id: planId, activated_at: at });
      return { site_id: siteId, plan_id: planId, activated_at: at };
    },
    async getSummary(siteId) {
      checkSite(siteId);
      const date = nowDate(), { planId, plan } = await resolve(siteId), p = periodKey(plan, date);
      const metrics = {};
      for (const metric of METERED_METRICS) {
        const used = await adapter.getUsage(siteId, metric, p);
        metrics[metric] = metricView(metric, used, plan.limits[metric] ?? null, warnRatio);
      }
      const upgrade_required = Object.values(metrics).some((m) => m.state === 'warning' || m.state === 'exhausted');
      return { site_id: siteId, plan_id: planId, period_key: p, warn_ratio: warnRatio, upgrade_required, metrics, generated_at: iso(date) };
    },
    async consume(siteId, metric, quantity = 1, { idempotencyKey, occurredAt } = {}) {
      checkSite(siteId); checkMetric(metric); checkQty(quantity);
      if (idempotencyKey !== undefined && (typeof idempotencyKey !== 'string' || idempotencyKey.length < 8 || idempotencyKey.length > 128 || /[\u0000-\u001f\u007f]/.test(idempotencyKey))) {
        throw new UsageValidationError('idempotency_key');
      }
      const date = nowDate(), { planId, plan } = await resolve(siteId), p = periodKey(plan, date);
      const limit = plan.limits[metric] ?? null;
      const keyHash = idempotencyKey === undefined ? null : await sha256Hex(`${siteId}\u0000${idempotencyKey}`);
      const result = await adapter.incrementUsage({ siteId, metric, periodKey: p, delta: quantity, limit, keyHash, fingerprint: `${metric}:${quantity}`, occurredAt: iso(occurredAt ?? date) });
      if (result.conflict) throw new IdempotencyConflictError();
      if (result.exceeded) throw new QuotaExceededError({ siteId, planId, metric, limit, used: result.used, requested: quantity, retryAfterSeconds: retryAfter(plan, date) });
      const view = metricView(metric, result.used, limit, warnRatio);
      return { site_id: siteId, plan_id: planId, period_key: p, ...view, quantity, duplicate: Boolean(result.duplicate), event: result.event ? { ...result.event } : null };
    },
    async listEvents(siteId, { limit = 50 } = {}) {
      checkSite(siteId);
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new UsageValidationError('limit');
      return (await adapter.listEvents(siteId, limit)).map((e) => ({ event_id: e.event_id, site_id: e.site_id, metric: e.metric, quantity: e.quantity, period_key: e.period_key, occurred_at: e.occurred_at }));
    },
  };
}

