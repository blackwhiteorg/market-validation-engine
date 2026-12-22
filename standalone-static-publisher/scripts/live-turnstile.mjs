// Live end-to-end checks for the deployed ChatGPT Static Publisher (part B).
import { check, jsonOf, log, parse, req, sleep, wrangler } from './deploy-helpers.mjs';

export async function runTurnstileChecks({ panelOrigin, contentOrigin, operatorToken, tsSecret, suffix, html, testObjects, panelCfg, root }) {
  const pubInit = (extra = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Publish-Token': operatorToken }, body: JSON.stringify({ html, slug: `qa-e2e-${suffix}`.slice(0, 32), ...extra }) });

  const huge = await parse(await req(`${panelOrigin}/api/publish`, pubInit({ slug: `qa-big-${suffix}`.slice(0, 32), html: `<html><body>${'a'.repeat(530 * 1024)}</body></html>` })));
  check('Oversize HTML request rejected with 413', huge.status === 413, `status ${huge.status}`);

  log('Setting TURNSTILE_SECRET secret on panel Worker.');
  wrangler(root, ['secret', 'put', 'TURNSTILE_SECRET', '--config', panelCfg], `${tsSecret}\n`);
  let tsStatus = 0;
  let tsError = '';
  const tsSlug = `qa-ts-${suffix}`.slice(0, 32);
  for (let i = 0; i < 8; i++) {
    const r = await parse(await req(`${panelOrigin}/api/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html, slug: tsSlug }) }));
    tsStatus = r.status;
    tsError = jsonOf(r.text).error || '';
    if (tsStatus === 403 && tsError === 'turnstile_failed') break;
    if (tsStatus === 201) testObjects.push(`sites/${tsSlug}.html`);
    await sleep(2000);
  }
  check('After TURNSTILE_SECRET is attached, publish without Turnstile token fails closed (403)', tsStatus === 403 && tsError === 'turnstile_failed', `status ${tsStatus}, error ${tsError || 'none'}`);
  if (tsStatus === 403) {
    const rSite = await parse(await req(`${contentOrigin}/${tsSlug}`));
    check('Unverified Turnstile publish did not create content (404)', rSite.status === 404, `status ${rSite.status}`);
  }
}
