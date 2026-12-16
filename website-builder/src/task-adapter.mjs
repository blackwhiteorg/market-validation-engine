// Private customer request -> BUILDER task adapter (docs/website-builder-agent-site-contract.md).
// Runs in the product API; inject authorize, store, and publishIssue. No network or token here.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ROLE_RE = /^builder-[a-z0-9-]{2,48}$/;
const KEY_RE = /^builder-[a-z0-9-]{3,60}$/;
const SITE_REF_RE = /^site_[a-z0-9]{16}$/;
const enc = new TextEncoder();
const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const sha256 = async (value) => hex(await crypto.subtle.digest('SHA-256', enc.encode(value)));
const clone = (value) => JSON.parse(JSON.stringify(value));

export class AdapterError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const fail = (status, code, message) => {
  throw new AdapterError(status, code, message);
};

// Defense in depth for short public summaries. Raw request_text is never accepted as public text.
export function redactPublicText(value, max = 800) {
  if (typeof value !== 'string') return '';
  let out = value.replace(/[\u0000-\u001f\u007f]/g, ' ');
  out = out
    .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, '[redacted-email]')
    .replace(/\b(?:token|secret|api[_-]?key|password|passwd|authorization)\s*[:=]\s*\S+/gi, '[redacted-secret]')
    .replace(/https?:\/\/\S+/gi, '[redacted-url]')
    .replace(/\+?\d[\d\s\-().]{7,}\d/g, '[redacted-phone]')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted-token]')
    .replace(/\s+/g, ' ')
    .trim();
  return out.slice(0, max);
}

function publicList(items, maxItems = 12, maxLen = 240) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => redactPublicText(String(item ?? ''), maxLen))
    .filter(Boolean)
    .slice(0, maxItems);
}

function renderIssue(input) {
  // depends_on keys are already schema-validated; do not pass them through free-text redaction,
  // because long valid task keys would be masked as tokens and silently dropped.
  const depends = (Array.isArray(input.depends_on) ? input.depends_on : [])
    .filter((item) => typeof item === 'string' && KEY_RE.test(item))
    .filter((item, index, all) => all.indexOf(item) === index)
    .slice(0, 8);
  const dependsText = depends.length ? depends.map((key) => '- `' + key + '`').join('\n') : '- —';
  const scope = renderLines(input.scope);
  const deliverables = renderLines(input.deliverables);
  const acceptance = renderLines(input.acceptance_criteria);
  const constraints = renderLines(input.constraints);
  const summary = redactPublicText(input.summary, 800);
  return [
    '## Agent role',
    input.role,
    '',
    '## Project type',
    'BUILDER',
    '',
    '## Task key',
    input.task_key,
    '',
    '## Parent issue',
    '#' + input.parent_issue,
    '',
    '## Site reference',
    'MVE_SITE_REF: ' + input.site_ref,
    '',
    '## Depends on Task Keys',
    dependsText,
    '',
    '## Objective',
    'Project type: BUILDER. ' + summary,
    '',
    '## Scope',
    scope,
    '',
    '## Deliverables',
    deliverables,
    '',
    '## Acceptance criteria',
    acceptance,
    '',
    '## Constraints',
    constraints,
    '',
    'MVE_CORRELATION_ID: ' + input.correlation_id,
    '<!-- MVE_TASK_KEY: ' + input.task_key + ' -->',
    '<!-- MVE_SITE_REF: ' + input.site_ref + ' -->',
    '',
  ].join('\n');
}

function renderLines(items) {
  const clean = publicList(items);
  return clean.length ? clean.map((item) => '- ' + item).join('\n') : '- —';
}

export function createMemoryStore() {
  const sites = new Map();
  const tasks = new Map();
  const events = [];
  const idem = new Map();
  const idemKey = (siteId, key) => siteId + '|builder-task-create|' + key;
  return {
    sites,
    tasks,
    events,
    idem,
    setSiteRef(siteId, siteRef) {
      sites.set(siteId, siteRef);
    },
    getSiteRef(siteId) {
      return sites.get(siteId) ?? null;
    },
    async claimIdempotency(siteId, key, requestHash) {
      const k = idemKey(siteId, key);
      const prev = idem.get(k);
      if (!prev) {
        idem.set(k, { state: 'pending', request_hash: requestHash });
        return { state: 'created' };
      }
      if (prev.request_hash !== requestHash) return { state: 'conflict' };
      if (prev.state === 'pending') return { state: 'pending' };
      return { state: 'replay', record: clone(prev) };
    },
    async completeIdempotency(siteId, key, result) {
      const k = idemKey(siteId, key);
      const prev = idem.get(k) || {};
      idem.set(k, {
        state: 'completed',
        request_hash: prev.request_hash,
        response_ref: result.task.id,
        result: clone(result),
      });
    },
    async releaseIdempotency(siteId, key) {
      idem.delete(idemKey(siteId, key));
    },
    async saveTask(task) {
      tasks.set(task.id, clone(task));
    },
    async appendEvent(event) {
      events.push(clone(event));
    },
  };
}

export function createTaskAdapter({
  store,
  authorize,
  publishIssue,
  now = () => new Date(),
} = {}) {
  if (!store) fail(500, 'internal_error', 'store is required');
  if (typeof publishIssue !== 'function') fail(500, 'internal_error', 'publishIssue is required');

  async function createTask(input = {}) {
    const siteId = input.site_id;
    const ownerId = input.owner_id;
    const siteRef = input.site_ref;
    const key = input.idempotency_key;
    const projectType = input.project_type;
    const role = input.role;
    const taskKey = input.task_key;
    const title = input.title;
    const summary = input.summary;
    const sourceText = typeof input.source_text === 'string' ? input.source_text : '';
    const idemKey = key;

    if (!UUID_RE.test(String(siteId || '')) || !UUID_RE.test(String(ownerId || ''))) {
      fail(422, 'validation_failed', 'valid site_id and owner_id are required');
    }
    if (typeof idemKey !== 'string' || idemKey.length < 8 || idemKey.length > 128) {
      fail(400, 'invalid_request', 'Idempotency-Key must be 8..128 characters');
    }
    if (projectType !== 'BUILDER') fail(422, 'validation_failed', 'project_type must be BUILDER');
    if (typeof role !== 'string' || !ROLE_RE.test(role)) {
      fail(422, 'validation_failed', 'invalid builder role');
    }
    if (typeof taskKey !== 'string' || !KEY_RE.test(taskKey)) {
      fail(422, 'validation_failed', 'invalid task_key');
    }
    if (typeof title !== 'string' || !title.trim()) fail(422, 'validation_failed', 'title is required');
    if (typeof summary !== 'string' || summary.trim().length < 5) fail(422, 'validation_failed', 'summary is required');
    if (!SITE_REF_RE.test(String(siteRef || ''))) fail(422, 'validation_failed', 'invalid site_ref');

    const parentIssue = input.parent_issue ?? 223;
    if (!Number.isInteger(parentIssue) || parentIssue < 1 || parentIssue > 99999) {
      fail(422, 'validation_failed', 'invalid parent_issue');
    }
    const dependsOn = Array.isArray(input.depends_on) ? input.depends_on : [];
    if (dependsOn.some((item) => typeof item !== 'string' || !KEY_RE.test(item))) {
      fail(422, 'validation_failed', 'invalid depends_on task key');
    }
    for (const field of ['scope', 'deliverables', 'acceptance_criteria', 'constraints']) {
      if (input[field] !== undefined && !Array.isArray(input[field])) {
        fail(422, 'validation_failed', field + ' must be an array');
      }
    }

    if (typeof authorize !== 'function' || !(await authorize(siteId, ownerId))) {
      fail(404, 'not_found', 'resource not found');
    }
    const storedRef = typeof store.getSiteRef === 'function' ? await store.getSiteRef(siteId) : null;
    if (!storedRef || storedRef !== siteRef) fail(404, 'not_found', 'resource not found');

    const canonical = {
      site_id: siteId,
      owner_id: ownerId,
      site_ref: siteRef,
      task_key: taskKey,
      role,
      project_type: projectType,
      title,
      summary,
      source_text: sourceText,
      parent_issue: parentIssue,
      depends_on: dependsOn,
      scope: input.scope ?? [],
      deliverables: input.deliverables ?? [],
      acceptance_criteria: input.acceptance_criteria ?? [],
      constraints: input.constraints ?? [],
    };
    const requestHash = await sha256(JSON.stringify(canonical));

    if (typeof store.claimIdempotency !== 'function') fail(500, 'internal_error', 'store claimIdempotency missing');
    const claim = await store.claimIdempotency(siteId, idemKey, requestHash);
    if (claim.state === 'conflict') fail(409, 'idempotency_conflict', 'idempotency key reused with a different request');
    if (claim.state === 'pending') fail(409, 'conflict', 'request is already in progress');
    if (claim.state === 'replay') return { ...clone(claim.record.result), replayed: true };

    let correlationId = input.correlation_id;
    if (correlationId === undefined || correlationId === null || correlationId === '') {
      correlationId = crypto.randomUUID();
    } else if (!UUID_RE.test(String(correlationId))) {
      await store.releaseIdempotency?.(siteId, idemKey);
      fail(422, 'validation_failed', 'invalid correlation_id');
    }

    const safeTitle = redactPublicText(title, 120) || 'درخواست تغییر سایت';
    const issueTitle = '[AGENT-TASK] [BUILDER] ' + safeTitle;
    const issueBody = renderIssue({
      ...canonical,
      role,
      task_key: taskKey,
      site_ref: siteRef,
      parent_issue: parentIssue,
      correlation_id: correlationId,
      depends_on: dependsOn,
      scope: input.scope ?? [],
      deliverables: input.deliverables ?? [],
      acceptance_criteria: input.acceptance_criteria ?? [],
      constraints: input.constraints ?? [],
    });

    let published;
    try {
      published = await publishIssue({ title: issueTitle, body: issueBody });
      if (!published || !Number.isInteger(published.issue_number) || published.issue_number < 1) {
        throw new Error('publisher returned no issue_number');
      }
    } catch (error) {
      await store.releaseIdempotency?.(siteId, idemKey);
      fail(502, 'publish_failed', 'issue publisher failed');
    }

    const task = {
      id: crypto.randomUUID(),
      site_id: siteId,
      site_ref: siteRef,
      owner_id: ownerId,
      task_key: taskKey,
      role,
      project_type: 'BUILDER',
      status: 'queued',
      correlation_id: correlationId,
      issue_number: published.issue_number,
      issue_url: typeof published.html_url === 'string' ? published.html_url : null,
      created_at: now().toISOString(),
    };
    const result = {
      task,
      issue: { title: issueTitle, body: issueBody },
    };
    await store.saveTask(task);
    if (typeof store.appendEvent === 'function') {
      await store.appendEvent({
        site_id: siteId,
        task_id: task.id,
        event_type: 'task_queued',
        actor_type: 'system',
        payload_redacted: {
          task_key: taskKey,
          role,
          issue_number: published.issue_number,
          correlation_id: correlationId,
        },
        created_at: task.created_at,
      });
    }
    if (typeof store.completeIdempotency === 'function') {
      await store.completeIdempotency(siteId, idemKey, result);
    }
    return { ...clone(result), replayed: false };
  }

  return { createTask };
}
