// Live end-to-end checks for the deployed ChatGPT Static Publisher (part A).
import { check, jsonOf, log, parse, req, sleep } from './deploy-helpers.mjs';

export async function runLiveChecks({ panelOrigin, contentOrigin, siteKey, tsSecret, operatorToken }) {
  const testObjects = [];

  // Turnstile secret check against the real siteverify endpoint.
  const sv = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: tsSecret, response: 'qa-dummy-token' }),
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(15000),
  });
  const svData = await sv.json();
  const codes = Array.isArray(svData['error-codes']) ? svData['error-codes'] : [];
  check('Turnstile secret accepted by siteverify', sv.status === 200 && svData.success === false && codes.includes('invalid-input-response') && !codes.includes('invalid-input-secret'), codes.join(','));

  const page = await parse(await req(`${panelOrigin}/`));
  const pageCsp = page.headers.get('content-security-policy') || '';
  check('Panel page loads (Persian RTL, no-store, nosniff, Turnstile CSP)', page.status === 200 && page.text.includes('lang="fa"') && page.headers.get('cache-control') === 'no-store' && page.headers.get('x-content-type-options') === 'nosniff' && pageCsp.includes('https://challenges.cloudflare.com') && pageCsp.includes("frame-ancestors 'none'"), `status ${page.status}`);
  const cfgRes = await parse(await req(`${panelOrigin}/api/config`));
  const cfgData = jsonOf(cfgRes.text);
  check('/api/config returns correct contentOrigin and site key', cfgRes.status === 200 && cfgData.turnstileSiteKey === siteKey && cfgData.contentOrigin === contentOrigin && cfgData.maxHtmlBytes === 524288, `status ${cfgRes.status}`);

  const pMissing = await parse(await req(`${panelOrigin}/site-does-not-exist`));
  check('Panel host does not serve content paths (404)', pMissing.status === 404 && jsonOf(pMissing.text).error === 'not_found', `status ${pMissing.status}`);
  const cRoot = await parse(await req(`${contentOrigin}/`));
  check('Content host does not serve panel root (404)', cRoot.status === 404, `status ${cRoot.status}`);
  const cCfg = await parse(await req(`${contentOrigin}/api/config`));
  check('Content host does not expose panel API (404)', cCfg.status === 404, `status ${cCfg.status}`);
  const cPost = await parse(await req(`${contentOrigin}/api/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }));
  check('Content host rejects writes with 405 Allow GET, HEAD', cPost.status === 405 && cPost.headers.get('allow') === 'GET, HEAD', `status ${cPost.status}`);

  const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36).padStart(3, '0')}`;
  const slug = `qa-e2e-${suffix}`.slice(0, 32);
  const html = '<!doctype html><html lang="fa" dir="rtl"><head><meta charset="utf-8"><title>تست زنده</title><style>body{font-family:Tahoma}</style></head><body><h1>تست زنده انتشار</h1><script>document.title="ok";</script></body></html>';
  const pubInit = (extra = {}) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Publish-Token': operatorToken }, body: JSON.stringify({ html, slug, ...extra }) });

  const unauth = await parse(await req(`${panelOrigin}/api/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ html, slug }) }));
  check('Publish without token is rejected before Turnstile attach (401)', unauth.status === 401 && jsonOf(unauth.text).error === 'unauthorized', `status ${unauth.status}`);

  let pub;
  for (let i = 0; i < 8; i++) {
    pub = await parse(await req(`${panelOrigin}/api/publish`, pubInit()));
    if (pub.status !== 401) break;
    await sleep(2000);
  }
  const pubData = jsonOf(pub.text);
  check('Publish with operator token stores HTML and returns URL (201)', pub.status === 201 && pubData.ok === true && pubData.slug === slug && pubData.url === `${contentOrigin}/${slug}` && /^[a-f0-9]{64}$/.test(pubData.editToken || ''), `status ${pub.status}, error ${pubData.error || 'none'}`);
  testObjects.push(`sites/${slug}.html`, `meta/${slug}.json`);

  const siteUrl = `${contentOrigin}/${slug}`;
  const site = await parse(await req(siteUrl));
  const csp = site.headers.get('content-security-policy') || '';
  check('Published URL serves exact HTML', site.status === 200 && site.text === html && site.headers.get('content-type') === 'text/html; charset=utf-8', `status ${site.status}`);
  check('Sandbox CSP without allow-same-origin, no cookies/CORS, safe headers', /(^|;)\s*sandbox\b/.test(csp) && csp.includes('sandbox allow-scripts') && !csp.includes('allow-same-origin') && csp.includes("frame-ancestors 'none'") && csp.includes("base-uri 'none'") && site.headers.get('x-content-type-options') === 'nosniff' && site.headers.get('referrer-policy') === 'no-referrer' && site.headers.get('cross-origin-resource-policy') === 'same-origin' && site.headers.get('set-cookie') === null && site.headers.get('access-control-allow-origin') === null && Boolean(site.headers.get('etag')), csp.slice(0, 100));

  const bytes = new TextEncoder().encode(html).byteLength;
  const head = await parse(await req(siteUrl, { method: 'HEAD' }));
  check('HEAD returns 200 with correct Content-Length and empty body', head.status === 200 && head.headers.get('content-length') === String(bytes) && head.text === '', `status ${head.status}, length ${head.headers.get('content-length')}`);

  const ow = await parse(await req(`${panelOrigin}/api/publish`, pubInit({ html: '<html><body>attacker</body></html>' })));
  const still = await parse(await req(siteUrl));
  check('Second publish to same slug returns 409 and original HTML stays', ow.status === 409 && jsonOf(ow.text).error === 'slug_taken' && still.text === html, `status ${ow.status}`);

  const badSlug = await parse(await req(`${panelOrigin}/api/publish`, pubInit({ slug: 'Bad_Slug' })));
  check('Invalid slug rejected with 400 invalid_slug', badSlug.status === 400 && jsonOf(badSlug.text).error === 'invalid_slug', `status ${badSlug.status}`);

  const randBody = await parse(await req(`${panelOrigin}/api/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Publish-Token': operatorToken }, body: JSON.stringify({ html }) }));
  const rand = jsonOf(randBody.text);
  check('Publish without slug returns 12-char random slug', randBody.status === 201 && /^[a-z0-9]{12}$/.test(rand.slug || '') && rand.url === `${contentOrigin}/${rand.slug}`, `status ${randBody.status}, error ${rand.error || 'none'}`);
  if (rand.slug) {
    testObjects.push(`sites/${rand.slug}.html`, `meta/${rand.slug}.json`);
    const rSite = await parse(await req(`${contentOrigin}/${rand.slug}`));
    check('Random-slug URL serves exact HTML', rSite.status === 200 && rSite.text === html, `status ${rSite.status}`);
  }

  // Real edit (owner edit token) on the published site.
  const updatedHtml = html.replace('تست زنده انتشار', 'تست زنده ویرایش‌شده');
  const upd = await parse(await req(`${panelOrigin}/api/sites/${slug}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Edit-Token': pubData.editToken },
    body: JSON.stringify({ html: updatedHtml }),
  }));
  const updData = jsonOf(upd.text);
  check('Owner update with edit token returns 200 and version 2', upd.status === 200 && updData.ok === true && updData.version === 2 && updData.url === `${contentOrigin}/${slug}`, `status ${upd.status}, error ${updData.error || 'none'}`);
  const afterUpd = await parse(await req(siteUrl));
  check('Updated HTML is served exactly at the same URL', afterUpd.status === 200 && afterUpd.text === updatedHtml, `status ${afterUpd.status}`);

  // Isolation: another site and its edit token cannot change this site.
  const slugB = `qa-iso-${suffix}`.slice(0, 32);
  const pubB = await parse(await req(`${panelOrigin}/api/publish`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Publish-Token': operatorToken },
    body: JSON.stringify({ html, slug: slugB }),
  }));
  const pubBData = jsonOf(pubB.text);
  check('Second site published with a distinct edit token', pubB.status === 201 && /^[a-f0-9]{64}$/.test(pubBData.editToken || '') && pubBData.editToken !== pubData.editToken, `status ${pubB.status}, error ${pubBData.error || 'none'}`);
  testObjects.push(`sites/${slugB}.html`, `meta/${slugB}.json`);
  const cross = await parse(await req(`${panelOrigin}/api/sites/${slug}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', 'X-Edit-Token': pubBData.editToken },
    body: JSON.stringify({ html: '<html><body>hijack</body></html>' }),
  }));
  check('Edit token from another site cannot update this site (403)', cross.status === 403 && jsonOf(cross.text).error === 'invalid_edit_token', `status ${cross.status}`);
  const stillA = await parse(await req(siteUrl));
  check('Cross-site edit attempt did not change content', stillA.status === 200 && stillA.text === updatedHtml, `status ${stillA.status}`);

  // Delete with owner edit token; deleted URL must return 404.
  const delB = await parse(await req(`${panelOrigin}/api/sites/${slugB}`, { method: 'DELETE', headers: { 'X-Edit-Token': pubBData.editToken } }));
  check('Owner delete removes the site (200)', delB.status === 200 && jsonOf(delB.text).deleted === true, `status ${delB.status}`);
  const goneB = await parse(await req(`${contentOrigin}/${slugB}`));
  check('Deleted site URL returns 404', goneB.status === 404, `status ${goneB.status}`);
  const crossDel = await parse(await req(`${panelOrigin}/api/sites/${slug}`, { method: 'DELETE', headers: { 'X-Edit-Token': pubBData.editToken } }));
  check('Deleted site token cannot delete another site (403)', crossDel.status === 403, `status ${crossDel.status}`);
  const delA = await parse(await req(`${panelOrigin}/api/sites/${slug}`, { method: 'DELETE', headers: { 'X-Edit-Token': pubData.editToken } }));
  check('Owner can delete the main test site (200)', delA.status === 200, `status ${delA.status}`);
  const goneA = await parse(await req(siteUrl));
  check('Deleted main site URL returns 404', goneA.status === 404, `status ${goneA.status}`);
  if (rand.slug) {
    const delRand = await parse(await req(`${panelOrigin}/api/sites/${rand.slug}`, { method: 'DELETE', headers: { 'X-Edit-Token': rand.editToken } }));
    check('Owner can delete the random-slug test site (200)', delRand.status === 200, `status ${delRand.status}`);
  }

  log('Part A live checks passed.');
  return { testObjects, suffix, html };
}
