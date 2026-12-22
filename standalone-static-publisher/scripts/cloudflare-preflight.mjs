#!/usr/bin/env node
// Read-only Cloudflare preflight for ChatGPT Static Publisher (Issue #942).
//
// Goals:
// - Check only what the MVP needs: token validity, account, Workers read,
//   R2 read, optional zone read and optional Turnstile read.
// - Never print, log, or forward the API token.
// - Only issue HTTP GET requests. This script cannot create or change anything.
//
// Usage (do not pass the token as a command-line argument):
//   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... \
//     node scripts/cloudflare-preflight.mjs
//
// Optional env:
//   CF_ZONE_NAME=chabooksaz.ir   # check whether the zone is visible on Cloudflare (read-only)
//   CF_BUCKET_NAME=...           # check whether the R2 bucket already exists
//   CF_CHECK_TURNSTILE=1         # also check Turnstile widget read permission

import { pathToFileURL } from 'node:url';

export const API_BASE = 'https://api.cloudflare.com/client/v4';
export const REQUEST_TIMEOUT_MS = 15_000;

export function redact(text, token) {
  let out = String(text ?? '');
  if (token) out = out.split(token).join('[REDACTED]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
  return out;
}

function summarizeApiError(res, token) {
  const parts = [];
  if (res.networkError) parts.push(res.networkError);
  if (res.status) parts.push(`HTTP ${res.status}`);
  const messages = Array.isArray(res.data?.errors)
    ? res.data.errors.map((e) => e && e.message).filter(Boolean)
    : [];
  if (messages.length) parts.push(messages.join('; '));
  return redact(parts.join(' - ') || 'no details', token).slice(0, 300);
}

async function apiGet(fetchImpl, token, path, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`${API_BASE}${path}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
      },
      signal: controller.signal,
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return { status: res.status, ok: res.ok, data };
  } catch (err) {
    return {
      status: 0,
      ok: false,
      data: null,
      networkError: err && err.name === 'AbortError' ? 'timeout' : 'network_error',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runPreflight({
  env = process.env,
  fetchImpl = fetch,
  log = console.log,
} = {}) {
  const token = String(env.CLOUDFLARE_API_TOKEN || '').trim();
  const logs = [];
  const checks = [];
  const write = (line) => {
    const safe = redact(line, token);
    logs.push(safe);
    log(safe);
  };
  const add = (id, status, detail) => {
    const safeDetail = redact(detail, token);
    checks.push({ id, status, detail: safeDetail });
    write(`[${status}] ${id}: ${safeDetail}`);
  };

  write('Cloudflare read-only preflight (GET only, token is never printed)');

  if (!token) {
    add(
      'token',
      'FAIL',
      'CLOUDFLARE_API_TOKEN is not set. Put it in the shell environment or GitHub Actions Secrets. Never paste it in chat, issues, or commits.',
    );
    write('Preflight result: NOT READY (missing token).');
    return { ok: false, checks, logs };
  }

  let accountId = String(env.CLOUDFLARE_ACCOUNT_ID || '').trim();

  // 1. Token validity. User API tokens use /user/tokens/verify.
  // Account-owned tokens may use /accounts/{id}/tokens/verify instead.
  let verify = await apiGet(fetchImpl, token, '/user/tokens/verify');
  if ((verify.status === 403 || verify.status === 404) && accountId) {
    const accountVerify = await apiGet(
      fetchImpl,
      token,
      `/accounts/${encodeURIComponent(accountId)}/tokens/verify`,
    );
    if (accountVerify.status === 200) verify = accountVerify;
  }
  const tokenActive =
    verify.status === 200 &&
    verify.data &&
    verify.data.success === true &&
    verify.data.result &&
    verify.data.result.status === 'active';
  if (!tokenActive) {
    add('token', 'FAIL', `Token verify failed: ${summarizeApiError(verify, token)}`);
    write('Preflight result: NOT READY (token check failed).');
    return { ok: false, checks, logs };
  }
  add('token', 'PASS', 'Token is valid and active.');

  // 2. Account ID. Prefer the explicit env value; otherwise discover it read-only.
  if (!accountId) {
    const accounts = await apiGet(fetchImpl, token, '/accounts');
    const list = Array.isArray(accounts.data?.result) ? accounts.data.result : [];
    if (accounts.status === 200 && accounts.data?.success === true && list.length === 1 && list[0]?.id) {
      accountId = String(list[0].id);
      add(
        'account',
        'WARN',
        `CLOUDFLARE_ACCOUNT_ID is not set; using the only visible account (${accountId}). Set the variable to make this explicit.`,
      );
    } else if (accounts.status === 200 && list.length > 1) {
      add(
        'account',
        'FAIL',
        `CLOUDFLARE_ACCOUNT_ID is not set and ${list.length} accounts are visible. Set CLOUDFLARE_ACCOUNT_ID explicitly.`,
      );
      write('Preflight result: NOT READY (ambiguous account).');
      return { ok: false, checks, logs };
    } else {
      add(
        'account',
        'FAIL',
        `CLOUDFLARE_ACCOUNT_ID is not set and GET /accounts returned no usable account: ${summarizeApiError(accounts, token)}`,
      );
      write('Preflight result: NOT READY (account not found).');
      return { ok: false, checks, logs };
    }
  } else {
    add('account', 'PASS', `Using CLOUDFLARE_ACCOUNT_ID from the environment (${accountId}).`);
  }

  const base = `/accounts/${encodeURIComponent(accountId)}`;

  // 3. Workers scripts read.
  const scripts = await apiGet(fetchImpl, token, `${base}/workers/scripts`);
  let workersOk = false;
  if (scripts.status === 200 && scripts.data?.success === true) {
    workersOk = true;
    const names = (Array.isArray(scripts.data.result) ? scripts.data.result : [])
      .map((s) => s?.id || s?.name)
      .filter(Boolean);
    add(
      'workers_read',
      'PASS',
      `Workers Scripts Read works; existing scripts: ${names.length ? names.join(', ') : 'none'}.`,
    );
  } else {
    add(
      'workers_read',
      'FAIL',
      `Cannot list Workers scripts; the token needs "Workers Scripts Read" on this account: ${summarizeApiError(scripts, token)}`,
    );
  }

  // 4. workers.dev subdomain (read-only).
  const sub = await apiGet(fetchImpl, token, `${base}/workers/subdomains`);
  if (sub.status === 200 && sub.data?.success === true) {
    const subdomain = sub.data.result?.subdomain;
    add(
      'workers_dev_subdomain',
      subdomain ? 'PASS' : 'WARN',
      subdomain
        ? `workers.dev subdomain: ${subdomain}.workers.dev`
        : 'No workers.dev subdomain is enabled yet. Enabling it is a write operation and needs owner approval.',
    );
  } else {
    add(
      'workers_dev_subdomain',
      'WARN',
      `Cannot read workers.dev subdomain: ${summarizeApiError(sub, token)}`,
    );
  }

  // 5. R2 buckets read.
  const buckets = await apiGet(fetchImpl, token, `${base}/r2/buckets`);
  let r2Ok = false;
  if (buckets.status === 200 && buckets.data?.success === true) {
    r2Ok = true;
    const rawList = buckets.data.result?.buckets ?? buckets.data.result;
    const names = (Array.isArray(rawList) ? rawList : [])
      .map((b) => b?.name)
      .filter(Boolean);
    add(
      'r2_read',
      'PASS',
      `Workers R2 Storage Read works; buckets: ${names.length ? names.join(', ') : 'none'}.`,
    );
    const expectedBucket = String(env.CF_BUCKET_NAME || '').trim();
    if (expectedBucket) {
      const exists = names.includes(expectedBucket);
      add(
        'r2_bucket_exists',
        exists ? 'PASS' : 'WARN',
        exists
          ? `Bucket ${expectedBucket} exists.`
          : `Bucket ${expectedBucket} is not in the list. Creating it is a write operation and needs owner approval.`,
      );
    }
  } else {
    add(
      'r2_read',
      'FAIL',
      `Cannot list R2 buckets; the token needs "Workers R2 Storage Read" on this account: ${summarizeApiError(buckets, token)}`,
    );
  }

  // 6. Optional zone read. A warning here is expected if DNS is not on Cloudflare.
  const zoneName = String(env.CF_ZONE_NAME || '').trim();
  if (zoneName) {
    const zones = await apiGet(fetchImpl, token, `/zones?name=${encodeURIComponent(zoneName)}`);
    const list = Array.isArray(zones.data?.result) ? zones.data.result : [];
    if (zones.status === 200 && zones.data?.success === true && list.length > 0) {
      const z = list[0];
      const ns = Array.isArray(z.name_servers) ? z.name_servers.join(', ') : 'n/a';
      add(
        'zone',
        z.status === 'active' ? 'PASS' : 'WARN',
        `Zone ${z.name} is visible (id ${z.id}, status ${z.status}, nameservers: ${ns}).`,
      );
    } else {
      add(
        'zone',
        'WARN',
        `Zone ${zoneName} was not returned. If its nameservers are not on Cloudflare (repo records show ArvanCloud), this is expected; moving DNS needs explicit owner approval. ${summarizeApiError(zones, token)}`,
      );
    }
  } else {
    add('zone', 'SKIP', 'CF_ZONE_NAME is not set; zone/DNS check skipped (not needed for a workers.dev-only test).');
  }

  // 7. Optional Turnstile read. Not required for deployment itself.
  if (String(env.CF_CHECK_TURNSTILE || '') === '1') {
    const widgets = await apiGet(fetchImpl, token, `${base}/challenges/widgets`);
    if (widgets.status === 200 && widgets.data?.success === true) {
      const list = Array.isArray(widgets.data.result) ? widgets.data.result : [];
      const names = list.map((w) => w?.name).filter(Boolean);
      add(
        'turnstile_read',
        'PASS',
        `Turnstile Read works; widgets: ${names.length ? names.join(', ') : 'none'}.`,
      );
    } else {
      add(
        'turnstile_read',
        'WARN',
        `Cannot list Turnstile widgets (optional permission "Turnstile Read"): ${summarizeApiError(widgets, token)}`,
      );
    }
  } else {
    add('turnstile_read', 'SKIP', 'CF_CHECK_TURNSTILE is not set; Turnstile check skipped.');
  }

  const ok = tokenActive && workersOk && r2Ok;
  write(
    ok
      ? 'Preflight result: READY for the checked read-only permissions.'
      : 'Preflight result: NOT READY (see FAIL lines above).',
  );
  return { ok, checks, logs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ok } = await runPreflight();
  process.exitCode = ok ? 0 : 1;
}
