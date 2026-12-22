#!/usr/bin/env node
// Deploy ChatGPT Static Publisher; never prints secrets.
import { rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { api, apiErr, log, must, safe, sleep, wrangler } from './deploy-helpers.mjs';
import { runLiveChecks } from './live-checks.mjs';
import { runTurnstileChecks } from './live-turnstile.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MODE = process.argv.includes('--diagnose') ? 'diagnose' : 'deploy';
const ACCOUNT_ID = String(process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
const BUCKET = String(process.env.CF_BUCKET_NAME || 'static-publisher-sites').trim();
const PANEL = String(process.env.CF_PANEL_WORKER || 'static-publisher-panel').trim();
const CONTENT = String(process.env.CF_CONTENT_WORKER || 'static-publisher-content').trim();
const WIDGET = 'ChatGPT Static Publisher Panel';
const PANEL_CFG = join(ROOT, '.wrangler-deploy-panel.toml');
const CONTENT_CFG = join(ROOT, '.wrangler-deploy-content.toml');
const NAME_RE = /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])?$/;

async function main() {
  if (!String(process.env.CLOUDFLARE_API_TOKEN || '').trim()) throw new Error('CLOUDFLARE_API_TOKEN is not set.');
  safe(/^[a-fA-F0-9]{32}$/, ACCOUNT_ID);
  safe(NAME_RE, BUCKET);
  safe(NAME_RE, PANEL);
  safe(NAME_RE, CONTENT);
  const base = `/accounts/${ACCOUNT_ID}`;

  const scripts = must(await api('GET', `${base}/workers/scripts`), 'List Workers');
  log(`Workers scripts: ${(scripts || []).map((s) => s.id || s.name).filter(Boolean).join(', ') || 'none'}`);
  const subRes = await api('GET', `${base}/workers/subdomains`);
  let subdomain = subRes.ok && subRes.data?.success ? subRes.data.result?.subdomain || '' : '';
  log(`workers.dev subdomain: ${subdomain ? `${subdomain}.workers.dev` : `none (${subRes.ok ? 'not enabled' : apiErr(subRes)})`}`);
  const bucketsRes = await api('GET', `${base}/r2/buckets`);
  const rawBuckets = bucketsRes.data?.result?.buckets ?? bucketsRes.data?.result;
  const buckets = (Array.isArray(rawBuckets) ? rawBuckets : []).map((b) => b?.name).filter(Boolean);
  log(`R2 buckets: ${bucketsRes.ok && bucketsRes.data?.success ? buckets.join(', ') || 'none' : `cannot list (${apiErr(bucketsRes)})`}`);
  const widgetsRes = await api('GET', `${base}/challenges/widgets`);
  const widgets = widgetsRes.ok && widgetsRes.data?.success && Array.isArray(widgetsRes.data.result) ? widgetsRes.data.result : [];
  log(`Turnstile widgets: ${widgetsRes.ok && widgetsRes.data?.success ? widgets.map((w) => `${w.name} [${w.sitekey}]`).join(', ') || 'none' : `cannot list (${apiErr(widgetsRes)})`}`);
  if (MODE === 'diagnose') { log('Diagnose complete.'); return; }

  if (!subdomain) {
    const wanted = String(process.env.CF_WORKERS_SUBDOMAIN || '').trim() || `static-publisher-${ACCOUNT_ID.slice(0, 8).toLowerCase()}`;
    safe(NAME_RE, wanted);
    log(`Enabling workers.dev subdomain: ${wanted}`);
    const r = must(await api('PUT', `${base}/workers/subdomains`, { subdomain: wanted }), 'Enable workers.dev subdomain');
    subdomain = r?.subdomain || wanted;
  }
  const panelHost = `${PANEL}.${subdomain}.workers.dev`;
  const panelOrigin = `https://${panelHost}`;
  const contentOrigin = `https://${CONTENT}.${subdomain}.workers.dev`;

  if (!buckets.includes(BUCKET)) {
    log(`Creating R2 bucket: ${BUCKET}`);
    const r = await api('POST', `${base}/r2/buckets`, { name: BUCKET });
    if (!r.ok || r.data?.success !== true) {
      const re = await api('GET', `${base}/r2/buckets`);
      const list = (re.data?.result?.buckets ?? re.data?.result) || [];
      if (!(Array.isArray(list) && list.some((b) => b?.name === BUCKET))) throw new Error(`Create R2 bucket failed: ${apiErr(r)}`);
    }
  }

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
    '[[r2_buckets]]', 'binding = "SITES"', `bucket_name = "${BUCKET}"`, '', '[vars]',
    `CONTENT_ORIGIN = "${contentOrigin}"`, ...(withSiteKey ? [`TURNSTILE_SITE_KEY = "${siteKey}"`] : []), '',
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
    wrangler(ROOT, ['secret', 'put', 'PUBLISH_TOKEN', '--config', PANEL_CFG], `${operatorToken}\n`);
    opSet = true;
    await sleep(4000);

    partA = await runLiveChecks({ panelOrigin, contentOrigin, siteKey, tsSecret, operatorToken });
    await runTurnstileChecks({ panelOrigin, contentOrigin, operatorToken, tsSecret, suffix: partA.suffix, html: partA.html, testObjects: partA.testObjects, panelCfg: PANEL_CFG, root: ROOT });

    log(`Panel URL: ${panelOrigin}`);
    log(`Content origin: ${contentOrigin}`);
    log(`R2 bucket: ${BUCKET}`);
    log(`Turnstile site key: ${siteKey}`);
    log('ALL LIVE TESTS PASSED');
  } catch (e) {
    failure = e;
  } finally {
    for (const key of partA?.testObjects || []) {
      const del = await api('DELETE', `${base}/r2/buckets/${BUCKET}/objects/${encodeURIComponent(key)}`);
      if (!del.ok || del.data?.success !== true) log(`WARN: could not delete QA object ${key}: ${apiErr(del)}`);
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
