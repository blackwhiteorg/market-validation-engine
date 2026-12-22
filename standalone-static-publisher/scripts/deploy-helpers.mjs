// Shared helpers for Cloudflare deploy and live checks. Never print secrets.
import { spawnSync } from 'node:child_process';
export const API = 'https://api.cloudflare.com/client/v4';

export function redact(v) {
  let out = String(v ?? '');
  for (const s of [process.env.CLOUDFLARE_API_TOKEN, process.env.TURNSTILE_SECRET, process.env.SP_OPERATOR_TOKEN, process.env.SUPABASE_SERVICE_ROLE_KEY]) {
    if (s) out = out.split(String(s).trim()).join('[REDACTED]');
  }
  return out.replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]');
}
export const log = (s) => console.log(redact(s));
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export function safe(re, v) {
  if (!re.test(String(v))) throw new Error(`unsupported value: ${JSON.stringify(v)}`);
}

export async function api(method, path, body) {
  const token = String(process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const headers = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${API}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

export function apiErr(r) {
  const errs = (Array.isArray(r.data?.errors) ? r.data.errors : []).map((e) => `${e.code ?? '?'}: ${e.message ?? ''}`);
  return redact(`HTTP ${r.status}${errs.length ? ` - ${errs.join('; ')}` : ''}`).slice(0, 300);
}

export function must(r, label) {
  if (!r.ok || r.data?.success !== true) throw new Error(`${label} failed: ${apiErr(r)}`);
  return r.data.result;
}

export function wrangler(root, args, input) {
  const r = spawnSync('npx', ['--yes', 'wrangler@4', ...args], {
    cwd: root, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1' }, input, encoding: 'utf8',
  });
  if (r.error) throw new Error(`wrangler start failed: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`wrangler ${args[0]} failed: ${redact(`${r.stdout || ''}\n${r.stderr || ''}`).slice(-1200)}`);
}

export async function req(url, init = {}) {
  for (let i = 0; i < 3; i++) {
    try { return await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(15000), ...init }); }
    catch (e) { if (i === 2) throw new Error(`request failed: ${redact(e?.message || e)}`); await sleep(1500); }
  }
}

export function check(label, cond, detail = '') {
  if (!cond) throw new Error(`LIVE TEST FAILED: ${label}${detail ? ` (${detail})` : ''}`);
  log(`PASS: ${label}`);
}
export const parse = async (r) => ({ status: r.status, headers: r.headers, text: await r.text() });
export const jsonOf = (s) => { try { return JSON.parse(s); } catch { return {}; } };
