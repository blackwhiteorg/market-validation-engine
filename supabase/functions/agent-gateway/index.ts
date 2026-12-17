// Public, capability-based agent gateway.
// This endpoint is unauthenticated at the Supabase JWT layer. Writes are guarded
// by a random, single-claim, 20-minute capability token.
// Never log capability tokens, GitHub tokens, or report contents.

const REPOSITORY = 'blackwhiteorg/market-validation-engine';
const GITHUB_API = 'https://api.github.com';
const MAX_REPORT_BYTES = 45 * 1024;
const CLAIM_TTL_MS = 20 * 60 * 1000;
const NO_TASK_TICKET_TTL_MS = 30 * 60 * 1000;
// An open status:in-progress task is normally being finalized by publish/apply.
// After this grace period it is stale and must be offered to the self-healing
// claim RPC so a failed workflow can never lock the queue forever.
const STALE_IN_PROGRESS_MS = 30 * 60 * 1000;
const MAX_CHECKPOINT_BYTES = 16 * 1024;
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Content-Type': 'application/json; charset=utf-8',
};

function reply(status: number, payload: Record<string, unknown>): Response {
  return new Response(JSON.stringify(payload), { status, headers: CORS_HEADERS });
}

function isUuid(value: unknown): value is string {
  return typeof value === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return bytesToHex(new Uint8Array(digest));
}

function serviceKey(): string {
  const raw = Deno.env.get('SUPABASE_SECRET_KEYS');
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed.default === 'string') return parsed.default;
    } catch {
      // Fall through to the legacy environment variable.
    }
  }
  return Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
}

async function databaseRpc(name: string, args: Record<string, unknown>): Promise<unknown> {
  const url = Deno.env.get('SUPABASE_URL');
  const key = serviceKey();
  if (!url || !key) throw new Error('gateway_database_not_configured');

  const response = await fetch(url.replace(/\/$/, '') + '/rest/v1/rpc/' + name, {
    method: 'POST',
    headers: {
      apikey: key,
      ...(key.startsWith('sb_secret_') ? {} : { Authorization: 'Bearer ' + key }),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(args),
  });

  const text = await response.text();
  if (!response.ok) {
    throw new Error('gateway_database_error_' + response.status + ': ' + text.slice(0, 300));
  }
  if (!text) return null;
  return JSON.parse(text);
}

async function checkRateLimit(req: Request, action: string, limit = 200): Promise<boolean> {
  // Coarse abuse control only; forwarding headers do not prove caller identity.
  const forwarded = req.headers.get('cf-connecting-ip')
    ?? req.headers.get('x-real-ip')
    ?? req.headers.get('x-forwarded-for')?.split(',')[0].trim()
    ?? 'unknown';
  const bucketHash = (await sha256('mve-rate:' + forwarded)).slice(0, 40);
  return await databaseRpc('agent_check_rate_limit', {
    p_bucket_key: action + ':' + bucketHash,
    p_limit: limit,
  }) === true;
}

function readRole(body: string): string | null {
  const lines = body.split(/\r?\n/);
  const headingIndex = lines.findIndex((line) => /^#{1,6}\s*Agent role\s*$/i.test(line.trim()));
  if (headingIndex < 0) return null;

  const backtick = String.fromCharCode(96);
  for (let i = headingIndex + 1; i < lines.length; i++) {
    const value = lines[i].trim();
    if (!value) continue;
    if (/^#{1,6}\s/.test(value)) return null;
    if (value.startsWith(backtick.repeat(3))) continue;
    let role = value;
    if (role.startsWith(backtick) && role.endsWith(backtick)) {
      role = role.slice(1, -1).trim();
    }
    return role.length > 0 && role.length <= 100 ? role : null;
  }
  return null;
}

function validateReportHandoff(report: string): string | null {
  const statusLine = report.split(/\r?\n/)
    .map((line) => line.trim().replace(/^[-*]\s*/, '').replace(/\*\*/g, ''))
    .find((line) => /^STATUS\s*:/i.test(line));
  const status = statusLine?.match(/^STATUS\s*:\s*(completed|partial|blocked)\b/i)?.[1]?.toLowerCase();
  if (!status) return 'report_status_required';

  const startMarker = '<!-- AGENT_TASKS_START -->';
  const endMarker = '<!-- AGENT_TASKS_END -->';
  if (report.split(startMarker).length !== 2 || report.split(endMarker).length !== 2) {
    return 'agent_tasks_block_required';
  }
  const start = report.indexOf(startMarker) + startMarker.length;
  const end = report.indexOf(endMarker, start);
  if (end < start) return 'agent_tasks_block_malformed';

  let payload: unknown;
  try {
    payload = JSON.parse(report.slice(start, end).trim());
  } catch {
    return 'agent_tasks_json_invalid';
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || (payload as Record<string, unknown>).schema_version !== 3
      || !Array.isArray((payload as Record<string, unknown>).tasks)) {
    return 'agent_tasks_schema_invalid';
  }
  const tasks = (payload as { tasks: unknown[] }).tasks;
  if (tasks.length > 2) return 'too_many_follow_up_tasks';
  if (status !== 'completed' && tasks.length === 0) return 'follow_up_task_required';
  return null;
}


function validateNoTaskProposal(report: string): string | null {
  const startMarker = '<!-- AGENT_TASKS_START -->';
  const endMarker = '<!-- AGENT_TASKS_END -->';
  if (report.split(startMarker).length !== 2 || report.split(endMarker).length !== 2) {
    return 'agent_tasks_block_required';
  }
  const start = report.indexOf(startMarker) + startMarker.length;
  const end = report.indexOf(endMarker, start);
  if (end < start) return 'agent_tasks_block_malformed';

  let payload: unknown;
  try {
    payload = JSON.parse(report.slice(start, end).trim());
  } catch {
    return 'agent_tasks_json_invalid';
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)
      || (payload as Record<string, unknown>).schema_version !== 3
      || !Array.isArray((payload as Record<string, unknown>).tasks)) {
    return 'agent_tasks_schema_invalid';
  }

  const tasks = (payload as { tasks: unknown[] }).tasks;
  // Zero proposals is valid: the backlog may already contain every useful task.
  // Never force agents to create duplicate or low-value work just to close no_task.
  if (tasks.length > 2) return 'too_many_follow_up_tasks';
  const keyPattern = /^[a-z0-9][a-z0-9-]{2,62}$/;
  const rolePattern = /^[a-z][a-z0-9._-]{1,79}$/;
  const stages = new Set([
    'evidence', 'offer', 'page', 'traffic', 'lead', 'qualification',
    'pilot', 'paid', 'repeatability', 'infrastructure',
  ]);
  const priorities = new Set(['P0', 'P1', 'P2', 'P3']);
  const keys = new Set<string>();
  for (const raw of tasks) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return 'agent_task_item_invalid';
    }
    const task = raw as Record<string, unknown>;
    if (typeof task.task_key !== 'string' || !keyPattern.test(task.task_key)
        || keys.has(task.task_key)) return 'agent_task_key_invalid';
    if (typeof task.role !== 'string' || !rolePattern.test(task.role)) {
      return 'agent_task_role_invalid';
    }
    if (typeof task.outcome_stage !== 'string' || !stages.has(task.outcome_stage)) {
      return 'agent_task_outcome_stage_invalid';
    }
    if (typeof task.priority !== 'string' || !priorities.has(task.priority)) {
      return 'agent_task_priority_invalid';
    }
    if (typeof task.title !== 'string' || task.title.trim().length < 8
        || task.title.length > 160) return 'agent_task_title_invalid';
    if (typeof task.objective !== 'string' || task.objective.trim().length < 30
        || task.objective.length > 4000) return 'agent_task_objective_invalid';
    if (typeof task.revenue_link !== 'string' || task.revenue_link.trim().length < 20
        || task.revenue_link.length > 600) return 'agent_task_revenue_link_invalid';
    for (const field of ['scope', 'deliverables', 'acceptance_criteria']) {
      const value = task[field];
      if (!Array.isArray(value) || value.length < 1 || value.length > 12
          || value.some((item) => typeof item !== 'string' || item.trim().length < 5
            || item.length > 800)) return 'agent_task_' + field + '_invalid';
    }
    const constraints = task.constraints === undefined ? [] : task.constraints;
    if (!Array.isArray(constraints) || constraints.length > 12
        || constraints.some((item) => typeof item !== 'string' || item.trim().length < 5
          || item.length > 800)) return 'agent_task_constraints_invalid';
    if (task.priority === 'P0') {
      if (!['pilot', 'paid'].includes(String(task.outcome_stage))
          || typeof task.priority_evidence !== 'string'
          || task.priority_evidence.trim().length < 10
          || task.priority_evidence.length > 500) return 'agent_task_p0_evidence_invalid';
    }
    const dependencies = task.depends_on === undefined ? [] : task.depends_on;
    if (!Array.isArray(dependencies) || dependencies.length > 5
        || dependencies.some((item) => typeof item !== 'string' || !keyPattern.test(item))
        || new Set(dependencies).size !== dependencies.length
        || dependencies.includes(task.task_key)) return 'agent_task_dependencies_invalid';
    if (task.experiment_id && (typeof task.experiment_id !== 'string'
        || !keyPattern.test(task.experiment_id))) return 'agent_task_experiment_id_invalid';
    if (task.market !== undefined && task.market !== ''
        && (typeof task.market !== 'string' || task.market.length > 120)) {
      return 'agent_task_market_invalid';
    }
    if (task.language !== undefined && task.language !== ''
        && (typeof task.language !== 'string' || task.language.length > 40)) {
      return 'agent_task_language_invalid';
    }
    keys.add(task.task_key);
  }
  return null;
}

function labelsFor(issue: Record<string, unknown>): string[] {
  const labels = Array.isArray(issue.labels) ? issue.labels : [];
  return labels.map((item) => {
    if (typeof item === 'string') return item.toLowerCase();
    if (item && typeof item === 'object' && 'name' in item) {
      return String((item as { name: unknown }).name).toLowerCase();
    }
    return '';
  });
}


async function syncClaimedIssueLabel(issue: Record<string, unknown>): Promise<boolean> {
  const number = Number(issue.number);
  const token = Deno.env.get('GITHUB_DISPATCH_TOKEN');
  if (!Number.isInteger(number) || number < 1 || !token) return false;

  const existing = Array.isArray(issue.labels) ? issue.labels : [];
  const labels = existing
    .map((item) => typeof item === 'string'
      ? item
      : item && typeof item === 'object' && 'name' in item
        ? String((item as { name: unknown }).name)
        : '')
    .filter((name) => name.length > 0 && !name.toLowerCase().startsWith('status:'));
  labels.push('status:claimed');

  try {
    const response = await fetch(
      GITHUB_API + '/repos/' + REPOSITORY + '/issues/' + number,
      {
        method: 'PATCH',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: 'Bearer ' + token,
          'X-GitHub-Api-Version': '2022-11-28',
          'Content-Type': 'application/json',
          'User-Agent': 'market-validation-engine-agent-gateway',
        },
        body: JSON.stringify({ labels: [...new Set(labels)] }),
      },
    );
    return response.ok;
  } catch {
    // The database claim remains authoritative; a label-sync failure must not
    // discard a successful claim or expose the capability ticket.
    return false;
  }
}

const MAX_TASK_PAGES = 10;
const TASK_PAGE_SIZE = 100;

async function getOpenAgentTasks(page: number): Promise<{
  tasks: Record<string, unknown>[];
  rawCount: number;
  lastPage: number;
}> {
  const token = Deno.env.get('GITHUB_DISPATCH_TOKEN');
  if (!token) throw new Error('github_task_reader_not_configured');

  const response = await fetch(
    GITHUB_API + '/repos/' + REPOSITORY
      + '/issues?state=open&per_page=' + TASK_PAGE_SIZE
      + '&page=' + page + '&sort=created&direction=desc',
    {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + token,
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'market-validation-engine-agent-gateway',
      },
    },
  );

  if (!response.ok) throw new Error('github_issue_read_failed_' + response.status);
  const value = await response.json();
  if (!Array.isArray(value)) throw new Error('github_issue_read_invalid_response');

  const linkHeader = response.headers.get('Link') ?? '';
  const lastMatch = linkHeader.match(/[?&]page=(\d+)[^>]*>;\s*rel="last"/i);
  const lastPage = Math.min(
    MAX_TASK_PAGES,
    lastMatch ? Math.max(1, Number(lastMatch[1])) : page,
  );

  const tasks = value.filter((issue: Record<string, unknown>) => {
    if (issue.pull_request || issue.state !== 'open') return false;
    if (typeof issue.title !== 'string' || !issue.title.startsWith('[AGENT-TASK]')) return false;
    const labels = labelsFor(issue);
    const excluded = [
      'status:done', 'status:blocked', 'status:cancelled',
      'status:review', 'status:waiting',
    ];
    if (labels.some((label) => excluded.includes(label))) return false;
    // status:claimed must reach the database RPC: the RPC rejects active
    // leases and reclaims expired ones, so stale labels self-heal instead of
    // hiding work forever. A fresh status:in-progress still protects the
    // report publish/apply window; a stale one is also offered to the RPC.
    if (labels.includes('status:in-progress')) {
      const updatedAt = Date.parse(
        typeof issue.updated_at === 'string' ? issue.updated_at : '',
      );
      const stale = !Number.isFinite(updatedAt)
        || Date.now() - updatedAt >= STALE_IN_PROGRESS_MS;
      if (!stale) return false;
    }
    return typeof issue.body === 'string' && readRole(issue.body) !== null;
  });

  return { tasks, rawCount: value.length, lastPage };
}

const TASK_PRIORITY_ORDER = ["P0", "P1", "P2", "P3"] as const;
const TASK_CLAIM_BATCH_SIZE = 100;

function priorityForTask(task: Record<string, unknown>): typeof TASK_PRIORITY_ORDER[number] {
  const body = typeof task.body === "string" ? task.body : "";
  const match = body.match(/(?:^|\r?\n)Priority:\s*(P[0-3])\s*(?:\r?\n|$)/i);
  const priority = match?.[1]?.toUpperCase();
  return TASK_PRIORITY_ORDER.includes(priority as typeof TASK_PRIORITY_ORDER[number])
    ? priority as typeof TASK_PRIORITY_ORDER[number]
    : "P2";
}

function shuffleIssueNumbers(tasks: Record<string, unknown>[]): number[] {
  const numbers = tasks
    .map((task) => Number(task.number))
    .filter((number) => Number.isInteger(number) && number > 0);
  for (let i = numbers.length - 1; i > 0; i--) {
    const random = new Uint32Array(1);
    crypto.getRandomValues(random);
    const j = random[0] % (i + 1);
    [numbers[i], numbers[j]] = [numbers[j], numbers[i]];
  }
  return numbers;
}

function prioritizedIssueBatches(tasks: Record<string, unknown>[]): number[][] {
  const groups: Record<string, Record<string, unknown>[]> = {
    P0: [],
    P1: [],
    P2: [],
    P3: [],
  };
  for (const task of tasks) groups[priorityForTask(task)].push(task);

  const batches: number[][] = [];
  for (const priority of TASK_PRIORITY_ORDER) {
    const numbers = shuffleIssueNumbers(groups[priority]);
    for (let offset = 0; offset < numbers.length; offset += TASK_CLAIM_BATCH_SIZE) {
      batches.push(numbers.slice(offset, offset + TASK_CLAIM_BATCH_SIZE));
    }
  }
  return batches;
}

function makeTicket(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

async function claim(req: Request, agentUid: string): Promise<Response> {
  if (!await checkRateLimit(req, 'claim')) {
    return reply(429, { ok: false, error: 'rate_limited' });
  }

  if (!Deno.env.get('GITHUB_DISPATCH_TOKEN')) {
    return reply(503, { ok: false, error: 'gateway_not_fully_configured' });
  }

  const ticket = makeTicket();
  const ticketHash = await sha256(ticket);
  const expiresAt = new Date(Date.now() + CLAIM_TTL_MS).toISOString();

  const firstPage = await getOpenAgentTasks(1);
  const allTasks = [...firstPage.tasks];
  for (let page = 2; page <= firstPage.lastPage; page++) {
    const pageResult = await getOpenAgentTasks(page);
    allTasks.push(...pageResult.tasks);
  }

  const taskByNumber = new Map(
    allTasks.map((task) => [Number(task.number), task]),
  );
  for (const batch of prioritizedIssueBatches(allTasks)) {
    const result = await databaseRpc('agent_try_claim_any', {
      p_issue_numbers: batch,
      p_agent_uid: agentUid,
      p_ticket_hash: ticketHash,
      p_lease_expires_at: expiresAt,
    });
    const row = Array.isArray(result) ? result[0] : null;
    if (!row || typeof row.claim_id !== 'string'
        || !Number.isInteger(row.claimed_issue_number)) {
      continue;
    }

    const issue = taskByNumber.get(Number(row.claimed_issue_number));
    if (!issue) throw new Error('claimed_issue_missing_from_task_list');

    const body = String(issue.body ?? '');
    const statusLabelSynced = await syncClaimedIssueLabel(issue);
    const progress = await databaseRpc('agent_get_progress', { p_issue_number: Number(issue.number) });
    return reply(200, {
      ok: true,
      status: 'claimed',
      status_label_sync: statusLabelSynced ? 'synced' : 'pending',
      agent_uid: agentUid,
      claim_id: row.claim_id,
      ticket,
      expires_at: expiresAt,
      task: {
        issue_number: Number(issue.number),
        title: String(issue.title ?? ''),
        url: String(issue.html_url ?? ''),
        role: readRole(body),
        body,
        progress: progress ?? null,
      },
    });
  }

  const requestId = crypto.randomUUID();
  const requestTicket = makeTicket();
  const requestExpiresAt = new Date(Date.now() + NO_TASK_TICKET_TTL_MS).toISOString();
  const issued = await databaseRpc('agent_issue_no_task_request', {
    p_request_id: requestId,
    p_agent_uid: agentUid,
    p_capability_hash: await sha256(requestTicket),
    p_expires_at: requestExpiresAt,
  });
  if (issued !== true) throw new Error('no_task_request_ticket_not_issued');
  return reply(200, {
    ok: true,
    status: 'no_task',
    agent_uid: agentUid,
    no_task_request: {
      request_id: requestId,
      ticket: requestTicket,
      expires_at: requestExpiresAt,
    },
  });
}

async function renew(req: Request, agentUid: string, input: Record<string, unknown>): Promise<Response> {
  if (!await checkRateLimit(req, 'renew')) return reply(429, { ok: false, error: 'rate_limited' });
  const claimId = input.claim_id, issueNumber = input.issue_number, ticket = input.ticket;
  if (!isUuid(claimId) || !Number.isInteger(issueNumber) || Number(issueNumber) < 1
      || typeof ticket !== 'string' || !/^[0-9a-f]{64}$/i.test(ticket)) {
    return reply(400, { ok: false, error: 'invalid_claim_reference' });
  }
  const expiry = await databaseRpc('agent_renew_claim', {
    p_claim_id: claimId, p_issue_number: issueNumber, p_agent_uid: agentUid,
    p_ticket_hash: await sha256(ticket),
  });
  if (typeof expiry !== 'string') return reply(409, { ok: false, error: 'claim_not_renewable' });
  return reply(200, { ok: true, status: 'renewed', expires_at: expiry });
}

async function checkpoint(req: Request, agentUid: string, input: Record<string, unknown>): Promise<Response> {
  if (!await checkRateLimit(req, 'checkpoint')) {
    return reply(429, { ok: false, error: 'rate_limited' });
  }
  const claimId = input.claim_id, issueNumber = input.issue_number, ticket = input.ticket;
  const progress = input.progress;
  if (!isUuid(claimId) || !Number.isInteger(issueNumber) || Number(issueNumber) < 1
      || typeof ticket !== 'string' || !/^[0-9a-f]{64}$/i.test(ticket)
      || !progress || typeof progress !== 'object' || Array.isArray(progress)
      || new TextEncoder().encode(JSON.stringify(progress)).byteLength > MAX_CHECKPOINT_BYTES) {
    return reply(400, { ok: false, error: 'invalid_checkpoint' });
  }
  const saved = await databaseRpc('agent_save_progress', {
    p_claim_id: claimId, p_issue_number: issueNumber, p_agent_uid: agentUid,
    p_ticket_hash: await sha256(ticket), p_progress: progress,
  });
  if (saved !== true) return reply(409, { ok: false, error: 'checkpoint_rejected' });
  return reply(200, { ok: true, status: 'checkpoint_saved' });
}

async function submit(
  req: Request,
  agentUid: string,
  input: Record<string, unknown>,
): Promise<Response> {
  if (!await checkRateLimit(req, 'submit')) {
    return reply(429, { ok: false, error: 'rate_limited' });
  }

  const claimId = input.claim_id;
  const issueNumber = input.issue_number;
  const ticket = input.ticket;
  const report = input.report;

  if (!isUuid(claimId) || !Number.isInteger(issueNumber) || Number(issueNumber) < 1) {
    return reply(400, { ok: false, error: 'invalid_claim_reference' });
  }
  if (typeof ticket !== 'string' || !/^[0-9a-f]{64}$/i.test(ticket)) {
    return reply(400, { ok: false, error: 'invalid_ticket' });
  }
  if (typeof report !== 'string' || report.trim().length === 0) {
    return reply(400, { ok: false, error: 'empty_report' });
  }
  const handoffError = validateReportHandoff(report);
  if (handoffError) return reply(422, { ok: false, error: handoffError });

  const reportBytes = new TextEncoder().encode(report);
  if (reportBytes.byteLength > MAX_REPORT_BYTES) {
    return reply(413, { ok: false, error: 'report_too_large', max_bytes: MAX_REPORT_BYTES });
  }

  const githubToken = Deno.env.get('GITHUB_DISPATCH_TOKEN');
  if (!githubToken) return reply(503, { ok: false, error: 'gateway_not_fully_configured' });

  const ticketHash = await sha256(ticket);
  const reportHash = await sha256(report);
  const reservation = await databaseRpc('agent_reserve_report', {
    p_claim_id: claimId,
    p_issue_number: issueNumber,
    p_agent_uid: agentUid,
    p_ticket_hash: ticketHash,
    p_report_hash: reportHash,
  });

  if (reservation === 'submitted') {
    return reply(200, { ok: true, status: 'submitted' });
  }
  // A previous request may have dispatched the event but failed before it
  // could finalize the database row. Re-dispatch the same report; the
  // GitHub workflow is idempotent for a given claim_id.
  if (reservation === 'delivering') {
    // Continue to dispatch below.
  }
  if (reservation !== 'reserved') {
    const code = reservation === 'expired' ? 410 : reservation === 'busy' ? 409 : 403;
    return reply(code, { ok: false, error: String(reservation ?? 'invalid_claim') });
  }

  const dispatchResponse = await fetch(
    GITHUB_API + '/repos/' + REPOSITORY + '/dispatches',
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + githubToken,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'market-validation-engine-agent-gateway',
      },
      body: JSON.stringify({
        event_type: 'agent_report',
        client_payload: {
          claim_id: claimId,
          agent_uid: agentUid,
          issue_number: issueNumber,
          report_sha256: reportHash,
          report,
        },
      }),
    },
  );

  if (!dispatchResponse.ok) {
    await databaseRpc('agent_finish_report', {
      p_claim_id: claimId,
      p_report_hash: reportHash,
      p_success: false,
    });
    return reply(502, {
      ok: false,
      error: 'github_dispatch_failed',
      github_status: dispatchResponse.status,
    });
  }

  await databaseRpc('agent_finish_report', {
    p_claim_id: claimId,
    p_report_hash: reportHash,
    p_success: true,
  });

  return reply(200, { ok: true, status: 'submitted' });
}


async function submitNoTask(
  req: Request,
  agentUid: string,
  input: Record<string, unknown>,
): Promise<Response> {
  if (!await checkRateLimit(req, 'no_task_submit', 5)) {
    return reply(429, { ok: false, error: 'rate_limited' });
  }

  const request = input.no_task_request;
  const requestId = request && typeof request === 'object'
    ? (request as Record<string, unknown>).request_id : null;
  const ticket = request && typeof request === 'object'
    ? (request as Record<string, unknown>).ticket : null;
  const report = input.report;

  if (!isUuid(requestId)
      || typeof ticket !== 'string' || !/^[0-9a-f]{64}$/i.test(ticket)) {
    return reply(400, { ok: false, error: 'invalid_no_task_request' });
  }
  if (typeof report !== 'string' || report.trim().length === 0) {
    return reply(400, { ok: false, error: 'empty_report' });
  }
  const reportBytes = new TextEncoder().encode(report);
  if (reportBytes.byteLength > MAX_REPORT_BYTES) {
    return reply(413, { ok: false, error: 'report_too_large', max_bytes: MAX_REPORT_BYTES });
  }
  const proposalError = validateNoTaskProposal(report);
  if (proposalError) return reply(422, { ok: false, error: proposalError });

  const githubToken = Deno.env.get('GITHUB_DISPATCH_TOKEN');
  if (!githubToken) return reply(503, { ok: false, error: 'gateway_not_fully_configured' });

  const reportHash = await sha256(report);
  const reservation = await databaseRpc('agent_reserve_no_task_request', {
    p_request_id: requestId,
    p_agent_uid: agentUid,
    p_capability_hash: await sha256(ticket),
    p_report_hash: reportHash,
  });

  if (reservation === 'submitted') {
    return reply(200, { ok: true, status: 'queued', request_id: requestId });
  }
  if (reservation !== 'reserved' && reservation !== 'delivering') {
    const code = reservation === 'expired' ? 410 : reservation === 'busy' ? 409 : 403;
    return reply(code, { ok: false, error: String(reservation ?? 'invalid_no_task_request') });
  }

  const dispatchResponse = await fetch(
    GITHUB_API + '/repos/' + REPOSITORY + '/dispatches',
    {
      method: 'POST',
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: 'Bearer ' + githubToken,
        'X-GitHub-Api-Version': '2022-11-28',
        'Content-Type': 'application/json',
        'User-Agent': 'market-validation-engine-agent-gateway',
      },
      body: JSON.stringify({
        event_type: 'agent_no_task',
        client_payload: {
          request_id: requestId,
          agent_uid: agentUid,
          report_sha256: reportHash,
          report,
        },
      }),
    },
  );

  if (!dispatchResponse.ok) {
    await databaseRpc('agent_finish_no_task_request', {
      p_request_id: requestId,
      p_report_hash: reportHash,
      p_success: false,
    });
    return reply(502, {
      ok: false,
      error: 'github_dispatch_failed',
      github_status: dispatchResponse.status,
    });
  }

  await databaseRpc('agent_finish_no_task_request', {
    p_request_id: requestId,
    p_report_hash: reportHash,
    p_success: true,
  });

  return reply(200, { ok: true, status: 'queued', request_id: requestId });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return reply(405, { ok: false, error: 'method_not_allowed' });
  }

  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > 300 * 1024) {
      return reply(413, { ok: false, error: 'request_too_large' });
    }

    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return reply(400, { ok: false, error: 'invalid_json_object' });
    }
    const input = parsed as Record<string, unknown>;
    const action = input.action;
    const agentUid = input.agent_uid;

    if (!isUuid(agentUid)) {
      return reply(400, { ok: false, error: 'agent_uid_must_be_uuid_v4' });
    }
    if (action === 'claim') return await claim(req, agentUid);
    if (action === 'renew') return await renew(req, agentUid, input);
    if (action === 'checkpoint') return await checkpoint(req, agentUid, input);
    if (action === 'submit') return await submit(req, agentUid, input);
    if (action === 'submit_no_task') return await submitNoTask(req, agentUid, input);

    return reply(400, { ok: false, error: 'unknown_action' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown_error';
    console.error('agent-gateway:', message.slice(0, 300));
    return reply(500, { ok: false, error: 'gateway_internal_error' });
  }
});
