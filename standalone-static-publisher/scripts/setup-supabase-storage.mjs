#!/usr/bin/env node
// Create/verify the independent private Supabase Storage bucket for Static
// Publisher. Never prints secrets. Does not modify existing buckets/policies.
//
// Required env:
//   SUPABASE_URL=https://hypvkvewzzbwnqoqokdx.supabase.co
//   SUPABASE_SERVICE_ROLE_KEY=...   (server-side only; never commit)
// Optional env:
//   SUPABASE_BUCKET=static-publisher-sites
//   SUPABASE_ACCESS_TOKEN=...       (personal access token, to apply SQL policies)
//   SUPABASE_PROJECT_REF=hypvkvewzzbwnqoqokdx
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const BUCKET = String(process.env.SUPABASE_BUCKET || 'static-publisher-sites').trim();
const ACCESS_TOKEN = String(process.env.SUPABASE_ACCESS_TOKEN || '').trim();
const PROJECT_REF = String(process.env.SUPABASE_PROJECT_REF || '').trim();
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

function log(line) {
  let out = String(line);
  for (const s of [SERVICE_KEY, ACCESS_TOKEN]) if (s) out = out.split(s).join('[REDACTED]');
  console.log(out);
}

async function sb(method, path, body) {
  const headers = { Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY, Accept: 'application/json' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${SUPABASE_URL}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch {}
  return { ok: res.ok, status: res.status, data };
}

function sbErr(r) {
  const msg = r.data?.message || r.data?.error || r.data?.statusCode || '';
  return `HTTP ${r.status}${msg ? ` - ${String(msg).slice(0, 200)}` : ''}`;
}

async function main() {
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(SUPABASE_URL)) throw new Error('SUPABASE_URL must be an https URL.');
  if (!SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set. Keep it in secret storage only.');
  if (!BUCKET_RE.test(BUCKET)) throw new Error('SUPABASE_BUCKET is not a valid bucket name.');

  const list = await sb('GET', '/storage/v1/bucket');
  if (!list.ok) throw new Error(`List buckets failed: ${sbErr(list)}`);
  const buckets = Array.isArray(list.data) ? list.data : [];
  const existing = buckets.find((b) => (b?.id || b?.name) === BUCKET);
  if (existing) {
    if (existing.public === true) {
      throw new Error(`Bucket ${BUCKET} already exists and is PUBLIC. Refusing to modify an existing bucket; use a new bucket name or ask the owner to check it.`);
    }
    log(`Bucket already exists and is private: ${BUCKET}`);
  } else {
    log(`Creating private bucket: ${BUCKET}`);
    const created = await sb('POST', '/storage/v1/bucket', {
      id: BUCKET,
      name: BUCKET,
      public: false,
      file_size_limit: 1024 * 1024,
      allowed_mime_types: ['text/html', 'application/json'],
    });
    if (!created.ok) throw new Error(`Create bucket failed: ${sbErr(created)}`);
    log(`Bucket created: ${BUCKET} (private)`);
  }

  const sqlPath = join(ROOT, 'supabase', 'setup-storage.sql');
  if (ACCESS_TOKEN && PROJECT_REF) {
    if (!/^[a-z0-9]{10,40}$/.test(PROJECT_REF)) throw new Error('SUPABASE_PROJECT_REF is invalid.');
    const query = readFileSync(sqlPath, 'utf8');
    const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT_REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${ACCESS_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    if (!res.ok) throw new Error(`Apply SQL policies failed: HTTP ${res.status}`);
    log('Applied restrictive SQL policies for this bucket.');
  } else {
    log('SQL policies not applied automatically (SUPABASE_ACCESS_TOKEN/SUPABASE_PROJECT_REF not set).');
    log(`Apply ${sqlPath} once in Supabase Dashboard -> SQL Editor (or rerun with the two optional env vars).`);
  }

  // Read-only anonymous probe: a private bucket must not serve objects publicly.
  const probe = await fetch(`${SUPABASE_URL}/storage/v1/object/public/${encodeURIComponent(BUCKET)}/sites/__probe__.html`);
  if (probe.status === 200) throw new Error('Security check failed: bucket responded 200 without authentication.');
  log(`Anonymous public access check: blocked (HTTP ${probe.status}).`);
  log('Supabase Storage setup complete.');
}

main().catch((e) => { console.error(`ERROR: ${String(e?.message || e)}`); process.exitCode = 1; });
