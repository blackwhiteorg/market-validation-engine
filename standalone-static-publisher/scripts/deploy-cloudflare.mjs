#!/usr/bin/env node
// Deploy ChatGPT Static Publisher (Workers + Supabase Storage); never prints secrets.
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSupabaseStorage } from '../src/supabase-storage.mjs';
import { api, apiErr, log, must, safe, sleep, wrangler } from './deploy-helpers.mjs';
import { runLiveChecks } from './live-checks.mjs';
import { runTurnstileChecks } from './live-turnstile.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODE = process.argv.includes('--diagnose') ? 'diagnose' : 'deploy';
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const SUPABASE_URL = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
const SUPABASE_SERVICE_KEY = String(process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const BUCKET = String(process.env.SUPABASE_BUCKET || 'static-publisher-sites').trim();
const PANEL = String(process.env.CF_PANEL_WORKER || 'static-publisher-panel').trim();
const CONTENT = String(process.env.CF_CONTENT_WORKER || 'static-publisher-content').trim();
const WIDGET = 'ChatGPT Static Publisher Panel';
const PANEL_CFG = join(ROOT, '.wrangler-deploy-panel.toml');
const CONTENT_CFG = join(ROOT, '.wrangler-deploy-content.toml');
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/;
const BUCKET_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;

async function sb(method, path, body) {
  if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set.');
  const headers = { Authorization: `Bearer ${SUPABASE_SERVICE_KEY}`, apikey: SUPABASE_SERVICE_KEY, Accept: 'application/json' };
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

async function ensureBucket() {
  const list = await sb('GET', '/storage/v1/bucket');
  if (!list.ok) throw new Error(`List Supabase buckets failed: ${sbErr(list)}`);
  const names = (Array.isArray(list.data) ? list.data : []).map((b) => b?.name || b?.id).filter(Boolean);
  if (names.includes(BUCKET)) return;
  log(`Creating private Supabase Storage bucket: ${BUCKET}`);
  const created = await sb('POST', '/storage/v1/bucket', {
    id: BUCKET,
    name: BUCKET,
    public: false,
    file_size_limit: 1024 * 1024,
    allowed_mime_types: ['text/html', 'application/json'],
  });
  if (!created.ok) {
    const again = await sb('GET', '/storage/v1/bucket');
    const names2 = (Array.isArray(again.data) ? again.data : []).map((b) => b?.name || b?.id).filter(Boolean);
    if (!again.ok || !names2.includes(BUCKET)) throw new Error(`Create Supabase bucket failed: ${sbErr(created)}`);
  }
}

async function main() {
  if (!String(process.env.CLOUDFLARE_API_TOKEN || '').trim()) throw new Error('CLOUDFLARE_API_TOKEN is not set.');
  safe(/^[a-fA-F0-9]{32}$/, ACCOUNT_ID);
  safe(NAME_RE, PANEL);
  safe(NAME_RE, CONTENT);
  safe(BUCKET_RE, BUCKET);
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(SUPABASE_URL)) throw new Error('SUPABASE_URL must be an https URL.');
  if (!SUPABASE_SERVICE_KEY) throw new Error('SUPABASE_SERVICE_ROLE_KEY is not set.');
  const base = `/accounts/${ACCOUNT_ID}`;

  const scripts = must(await api('GET', `${base}/workers/scripts`), 'List Workers');
  log(`Workers scripts: ${(scripts || []).map((s) => s.id || s.name).filter(Boolean).join(', ') || 'none'}`);
  const subRes = await api('GET', `${base}/workers/subdomain`);
  let subdomain = subRes.ok && subRes.data?.success ? subRes.data.result?.subdomain || '' : '';
  log(`workers.dev subdomain: ${subdomain ? `${subdomain}.workers.dev` : `none (${subRes.ok ? 'not enabled' : apiErr(subRes)})`}`);
  if (MODE !== 'diagnose') {
    const bucketsRes = await sb('GET', '/storage/v1/bucket');
    const names = (Array.isArray(bucketsRes.data) ? bucketsRes.data : []).map((b) => b?.name || b?.id).filter(Boolean);
    log(`Supabase buckets: ${bucketsRes.ok ? names.join(', ') || 'none' : `cannot list (${sbErr(bucketsRes)})`}`);
  }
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

  await ensureBucket();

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
    `name = "${name}"`, 'main = "src/worker.mjs"', 'compatibility_date = "2026-01-01"', 'workers_dev = true', '', '[vars]',
    `CONTENT_ORIGIN = "${contentOrigin}"`,
    `SUPABASE_URL = "${SUPABASE_URL}"`,
    `SUPABASE_BUCKET = "${BUCKET}"`,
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
    log(`Deploying panel Worker -> ${panelOrigin}`);
    wrangler(ROOT, ['deploy', '--config', PANEL_CFG]);
    log('Writing server-side Supabase secret to both Workers.');
    wrangler(ROOT, ['secret', 'put', 'SUPABASE_SERVICE_ROLE_KEY', '--config', CONTENT_CFG], `${SUPABASE_SERVICE_KEY}\n`);
    wrangler(ROOT, ['secret', 'put', 'SUPABASE_SERVICE_ROLE_KEY', '--config', PANEL_CFG], `${SUPABASE_SERVICE_KEY}\n`);
    wrangler(ROOT, ['secret', 'put', 'PUBLISH_TOKEN', '--config', PANEL_CFG], `${operatorToken}\n`);
    opSet = true;
    await sleep(4000);

    partA = await runLiveChecks({ panelOrigin, contentOrigin, siteKey, tsSecret, operatorToken });
    await runTurnstileChecks({ panelOrigin, contentOrigin, operatorToken, tsSecret, suffix: partA.suffix, html: partA.html, testObjects: partA.testObjects, panelCfg: PANEL_CFG, root: ROOT });

    log(`Panel URL: ${panelOrigin}`);
    log(`Content origin: ${contentOrigin}`);
    log(`Supabase bucket: ${BUCKET}`);
    log(`Turnstile site key: ${siteKey}`);
    log('ALL LIVE TESTS PASSED');
  } catch (e) {
    failure = e;
  } finally {
    if ((partA?.testObjects || []).length) {
      try {
        const storage = createSupabaseStorage({
          env: { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: SUPABASE_SERVICE_KEY, SUPABASE_BUCKET: BUCKET },
        });
        for (const key of partA.testObjects) {
          try {
            await storage.delete(key);
          } catch (e) {
            log(`WARN: could not delete QA object ${key}: ${e?.message || 'storage error'}`);
          }
        }
      } catch (e) {
        log(`WARN: could not initialize storage cleanup: ${e?.message || 'config error'}`);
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
