#!/usr/bin/env node
// Deploy ChatGPT Static Publisher; never prints secrets.
// Storage backend: private Supabase Storage bucket (Storage REST API).
// This script never creates or modifies the Supabase bucket or its policies.
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, apiErr, log, must, safe, sleep, wrangler } from './deploy-helpers.mjs';
import { runLiveChecks } from './live-checks.mjs';
import { runTurnstileChecks } from './live-turnstile.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODE = process.argv.includes('--diagnose') ? 'diagnose' : 'deploy';
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_BUCKET = String(
  process.env.SUPABASE_BUCKET || 'chatgpt-static-publisher-sites',
).trim();
const SUPABASE_SERVICE_ROLE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const PANEL = String(process.env.CF_PANEL_WORKER || 'static-publisher-panel').trim();
const CONTENT = String(process.env.CF_CONTENT_WORKER || 'static-publisher-content').trim();
const WIDGET = 'ChatGPT Static Publisher Panel';
const PANEL_CFG = join(ROOT, '.wrangler-deploy-panel.toml');
const CONTENT_CFG = join(ROOT, '.wrangler-deploy-content.toml');
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/;

function supabaseHeaders(key, extra = {}) {
  return { apikey: key, Authorization: `Bearer ${key}`, ...extra };
}

async function supabaseDeleteObject(key) {
  const url = `${SUPABASE_URL}/storage/v1/object/${SUPABASE_BUCKET}/${key}`;
  const res = await fetch(url, {
    method: 'DELETE',
    headers: supabaseHeaders(SUPABASE_SERVICE_ROLE_KEY),
  });
  return { ok: res.ok, status: res.status };
}

async function main() {
  if (!String(process.env.CLOUDFLARE_API_TOKEN || '').trim()) throw new Error('CLOUDFLARE_API_TOKEN is not set.');
  safe(/^[a-fA-F0-9]{32}$/, ACCOUNT_ID);
  safe(NAME_RE, PANEL);
  safe(NAME_RE, CONTENT);
  safe(NAME_RE, SUPABASE_BUCKET);
  if (!/^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(SUPABASE_URL)) {
    throw new Error('SUPABASE_URL must be an https URL (for example https://<project-ref>.supabase.co).');
  }
  if (!SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set. Provide it from a secure owner shell; it is written only to Worker secrets and never logged.');
  }
  const base = `/accounts/${ACCOUNT_ID}`;

  const scripts = must(await api('GET', `${base}/workers/scripts`), 'List Workers');
  log(`Workers scripts: ${(scripts || []).map((s) => s.id || s.name).filter(Boolean).join(', ') || 'none'}`);
  const subRes = await api('GET', `${base}/workers/subdomain`);
  let subdomain = subRes.ok && subRes.data?.success ? subRes.data.result?.subdomain || '' : '';
  log(`workers.dev subdomain: ${subdomain ? `${subdomain}.workers.dev` : `none (${subRes.ok ? 'not enabled' : apiErr(subRes)})`}`);
  log(`Supabase storage: project URL configured, bucket ${SUPABASE_BUCKET} (script does not create or modify Supabase buckets).`);
  const widgetsRes = await api('GET', `${base}/challenges/widgets`);
  const widgets = widgetsRes.ok && widgetsRes.data?.success && Array.isArray(widgetsRes.data.result) ? widgetsRes.data.result : [];
  log(`Turnstile widgets: ${widgetsRes.ok && widgetsRes.data?.success ? widgets.map((w) => `${w.name} [${w.sitekey}]`).join(', ') || 'none' : `cannot list (${apiErr(widgetsRes)})`}`);
  if (MODE === 'diagnose') { log('Diagnose complete.'); return; }

  if (!subdomain) {
    const wanted = String(process.env.CF_WORKERS_SUBDOMAIN || '').trim() || `static-publisher-${ACCOUNT_ID.slice(0, 8).toLowerCase()}`;
    safe(NAME_RE, wanted);
    log(`Enabling workers.dev subdomain: ${wanted}`);
    const r = must(await api('PUT', `${base}/workers/subdomain`, { subdomain: wanted }), 'Enable workers.dev subdomain');
    subdomain = r?.subdomain || wanted;
  }
  const panelHost = `${PANEL}.${subdomain}.workers.dev`;
  const panelOrigin = `https://${panelHost}`;
  const contentOrigin = `https://${CONTENT}.${subdomain}.workers.dev`;

  let siteKey = String(process.env.TURNSTILE_SITE_KEY || '').trim();
  let tsSecret = String(process.env.TURNSTILE_SECRET || '').trim();
  if (!siteKey || !tsSecret) {
    const existing = widgets.find((w) => w.name === WIDGET);
    if (existing) {
      siteKey = String(existing.sitekey || '');
      const r = must(await api('POST', `${base}/challenges/widgets/${encodeURIComponent(siteKey)}/rotate_secret`, { invalidate_immediately: true }), 'Rotate Turnstile secret');
      tsSecret = String(r?.secret || '');
    } else {
      const r = must(await api('POST', `${base}/challenges/widgets`, { name: WIDGET, domains: [panelHost], mode: 'managed' }), 'Create Turnstile widget (needs Turnstile Edit permission)');
      siteKey = String(r?.sitekey || '');
      tsSecret = String(r?.secret || '');
    }
    if (!siteKey || !tsSecret) throw new Error('Turnstile sitekey/secret missing; token may lack Turnstile Edit permission.');
  }

  const cfg = (name, withSiteKey) => [
    `name = "${name}"`, 'main = "src/worker.mjs"', 'compatibility_date = "2026-01-01"', 'workers_dev = true', '',
    '[vars]',
    `CONTENT_ORIGIN = "${contentOrigin}"`,
    `SUPABASE_URL = "${SUPABASE_URL}"`,
    `SUPABASE_BUCKET = "${SUPABASE_BUCKET}"`,
    ...(withSiteKey ? [`TURNSTILE_SITE_KEY = "${siteKey}"`] : []), '',
  ].join('\n');
  writeFileSync(CONTENT_CFG, cfg(CONTENT, false));
  writeFileSync(PANEL_CFG, cfg(PANEL, true));

  const operatorToken = String(process.env.SP_OPERATOR_TOKEN || '').trim();
  if (!operatorToken) throw new Error('SP_OPERATOR_TOKEN is not set.');
  const ephemeral = String(process.env.SP_OPERATOR_TOKEN_EPHEMERAL || '') === '1';
  let opSet = false;
  let failure = null;
  let partA = null;

  try {
    log(`Deploying content Worker -> ${contentOrigin}`);
    wrangler(ROOT, ['deploy', '--config', CONTENT_CFG]);
    // Private Supabase bucket access needs the service-role key in the Worker secret store.
    wrangler(ROOT, ['secret', 'put', 'SUPABASE_SERVICE_ROLE_KEY', '--config', CONTENT_CFG], `${SUPABASE_SERVICE_ROLE_KEY}\n`);
    log(`Deploying panel Worker -> ${panelOrigin}`);
    wrangler(ROOT, ['deploy', '--config', PANEL_CFG]);
    wrangler(ROOT, ['secret', 'put', 'SUPABASE_SERVICE_ROLE_KEY', '--config', PANEL_CFG], `${SUPABASE_SERVICE_ROLE_KEY}\n`);
    wrangler(ROOT, ['secret', 'put', 'PUBLISH_TOKEN', '--config', PANEL_CFG], `${operatorToken}\n`);
    opSet = true;
    await sleep(4000);

    partA = await runLiveChecks({ panelOrigin, contentOrigin, siteKey, tsSecret, operatorToken });
    await runTurnstileChecks({ panelOrigin, contentOrigin, operatorToken, tsSecret, suffix: partA.suffix, html: partA.html, testObjects: partA.testObjects, panelCfg: PANEL_CFG, root: ROOT });

    log(`Panel URL: ${panelOrigin}`);
    log(`Content origin: ${contentOrigin}`);
    log(`Supabase Storage bucket: ${SUPABASE_BUCKET}`);
    log(`Turnstile site key: ${siteKey}`);
    log('ALL LIVE TESTS PASSED');
  } catch (e) {
    failure = e;
  } finally {
    for (const key of partA?.testObjects || []) {
      try {
        const del = await supabaseDeleteObject(key);
        if (!del.ok) log(`WARN: could not delete QA object ${key}: HTTP ${del.status}`);
      } catch {
        log(`WARN: could not delete QA object ${key}: network error`);
      }
    }
    if (opSet && ephemeral) {
      try {
        wrangler(ROOT, ['secret', 'delete', 'PUBLISH_TOKEN', '--config', PANEL_CFG]);
      } catch (e) {
        const msg = `SECURITY CLEANUP FAILED: temporary PUBLISH_TOKEN not removed: ${e.message}`;
        log(msg);
        if (!failure) failure = new Error(msg);
      }
    }
    for (const f of [PANEL_CFG, CONTENT_CFG]) { try { rmSync(f, { force: true }); } catch {} }
  }
  if (failure) throw failure;
}

main().catch((e) => { console.error(`ERROR: ${String(e?.message || e)}`); process.exitCode = 1; });
