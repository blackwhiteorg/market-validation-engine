import test from 'node:test';
import assert from 'node:assert/strict';
import { createHostResolver, createMemoryRoutingStore } from '../src/host-resolver.mjs';
import { createMemoryCache, invalidate, handleRender, renderSitemap, renderRobots, errorResponse } from '../src/renderer-assets-seo-cache.mjs';

const H = 'sites.chabooksaz.ir';
const M = 'https://media.chabooksaz.ir';
const U = (c) => c.repeat(8) + '-1111-4111-8111-' + c.repeat(12);
const IDS = [U('1'), U('2'), U('3')];
const SL = ['alphaalpha12', 'betabetabeta', 'gammagamma12'];
const NM = ['آلفا', 'بتا', 'گاما'];
const AID = ['a', 'b', 'c'].map((c) => c.repeat(8) + '-aaaa-4aaa-8aaa-' + c.repeat(12));
const TPL = ['corporate-v1', 'catalog-v1', 'shop-v1'];
const asset = (i, o = {}) => ({
  id: AID[i], site_id: IDS[i], status: 'active', visibility: 'public', mime_type: 'image/webp',
  version: 2, ext: 'webp', alt: 'تصویر', variants: ['w480'],
  storage_key: `sites/${IDS[i]}/public/${AID[i]}/2/original.webp`, ...o,
});
const pageOf = (i, o = {}) => ({
  site_id: IDS[i], slug: 'home', title: `${NM[i]} ${TPL[i]} v${i + 1}`, description: 'توضیح',
  status: 'published', asset_ids: [AID[i]], ...o,
});
const siteOf = (i, version = i + 1) => ({ id: IDS[i], version, primary_host: H, status: 'published' });

function setup() {
  const store = createMemoryRoutingStore();
  IDS.forEach((id, i) => {
    const rel = id + '-rel';
    store.addSite({ site_id: id, public_slug: SL[i], status: 'active', deleted_at: null, active_release_id: rel,
      release: { id: rel, site_id: id, version_no: i + 1, status: 'published' } });
    for (const slug of ['home', 'about']) store.addPage(id, rel, slug, { site_id: id, status: 'published' });
  });
  store.addSite({ site_id: '44444444-4444-4444-8444-444444444444', public_slug: 'archivedslug1', status: 'archived', active_release_id: 'x', release: {} });
  return createHostResolver({ store });
}

async function serve(r, { i, slug = 'home', host = H, mode = 'public', cache, assets = IDS.map((_, k) => asset(k)) }) {
  const path = `/s/${SL[i]}${slug === 'home' ? '' : '/' + slug}`;
  const hit = await r.resolve({ host, path });
  if (hit.type !== 'page') return hit;
  assert.equal(hit.site_id, IDS[i]);
  const page = slug === 'about' ? pageOf(i, { slug: 'about', title: 'درباره ' + NM[i] }) : pageOf(i);
  return handleRender({ site: siteOf(i, hit.version_no), page, host, mode, path: hit.page_path, cache, assets, mediaBase: M, routeHost: host });
}

test('multi-site concurrent render isolates output, assets and cache', async () => {
  const r = setup(), cache = createMemoryCache();
  const first = await Promise.all(IDS.map((_, i) => serve(r, { i, cache })));
  for (let i = 0; i < 3; i++) {
    const res = first[i];
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-cache'], 'MISS');
    assert.equal(res.headers['x-render-site'], IDS[i]);
    assert.equal(res.headers['x-render-version'], String(i + 1));
    assert.equal(res.headers['cache-control'], 'public, max-age=300, stale-while-revalidate=60');
    assert.ok(res.key.startsWith(`public|${IDS[i]}|v${i + 1}|${H}|/s/${SL[i]}`));
    assert.ok(res.body.includes(`${NM[i]} ${TPL[i]} v${i + 1}`));
    assert.ok(res.body.includes(`${M}/sites/${IDS[i]}/public/${AID[i]}/2/`));
    IDS.forEach((id, j) => {
      if (j === i) return;
      assert.ok(!res.body.includes(id));
      assert.ok(!res.body.includes(AID[j]));
      assert.ok(!res.body.includes(NM[j]));
    });
  }
  assert.equal(cache.size(), 3);
  const second = await Promise.all(IDS.map((_, i) => serve(r, { i, cache })));
  second.forEach((res, i) => {
    assert.equal(res.headers['x-cache'], 'HIT');
    assert.equal(res.body, first[i].body);
  });
});

test('preview is uncached and noindex; invalidation is per site and version', async () => {
  const r = setup(), cache = createMemoryCache();
  const pub = await serve(r, { i: 0, cache });
  assert.ok(pub.body.includes('content="index,follow"'));
  assert.ok(pub.body.includes(`<link rel="canonical" href="https://${H}/`));
  const pre = await serve(r, { i: 0, mode: 'preview', cache });
  assert.equal(pre.status, 200);
  assert.equal(pre.headers['cache-control'], 'private, no-store');
  assert.equal(pre.headers['x-cache'], undefined);
  assert.ok(pre.body.includes('content="noindex,nofollow"') && !pre.body.includes('index,follow'));
  assert.ok(pre.key.startsWith('preview|') && pub.key.startsWith('public|'));
  assert.equal(cache.size(), 1);
  const b = await serve(r, { i: 1, cache });
  const v2 = pageOf(0, { title: 'آلفا نسخه ۲' });
  const s2 = siteOf(0, 2);
  const m2 = { site: s2, page: v2, host: H, mode: 'public', path: `/s/${SL[0]}`, cache };
  assert.equal(handleRender(m2).headers['x-cache'], 'MISS');
  assert.equal(cache.size(), 3);
  assert.equal(invalidate(cache, { siteId: IDS[0], version: 2 }), 1);
  assert.equal(cache.size(), 2);
  assert.equal((await serve(r, { i: 1, cache })).headers['x-cache'], 'HIT');
  assert.equal(handleRender(m2).headers['x-cache'], 'MISS');
  const rb = await serve(r, { i: 0, cache });
  assert.equal(rb.headers['x-cache'], 'HIT');
  assert.equal(rb.body, pub.body);
  assert.ok(rb.body.includes(`${NM[0]} ${TPL[0]} v1`));
  assert.equal(invalidate(cache, { siteId: IDS[0] }), 2);
  assert.equal(cache.size(), 1);
  assert.equal((await serve(r, { i: 1, cache })).body, b.body);
});

test('assets are site-scoped and unsafe, cross-site or spoofed requests fail closed', async () => {
  const r = setup();
  const own = asset(0);
  const priv = asset(0, { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', visibility: 'private' });
  const wrong = asset(0, { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', storage_key: `sites/${IDS[1]}/public/x/2/o.webp` });
  const tid = '99999999-9999-4999-8999-999999999999';
  const trav = asset(0, { id: tid, storage_key: `sites/${IDS[0]}/public/${tid}/2/../../sites/${IDS[1]}/x.webp` });
  const page = pageOf(0, { asset_ids: [own.id, AID[1], priv.id, wrong.id, trav.id] });
  const html = handleRender({ site: siteOf(0), page, host: H, path: `/s/${SL[0]}`, cache: createMemoryCache(),
    assets: [own, asset(1), priv, wrong, trav], mediaBase: M }).body;
  assert.ok(html.includes(`${M}/sites/${IDS[0]}/public/${own.id}/2/original.webp`));
  assert.ok(html.includes('vw480.webp 480w') && !html.includes(`sites/${IDS[1]}`));
  for (const x of [AID[1], priv.id, wrong.id, trav.id]) assert.ok(!html.includes(x), x);
  assert.deepEqual(await serve(r, { i: 0, host: 'evil.example.test' }), { type: 'not_found', cacheable: false });
  assert.deepEqual(await r.resolve({ host: H, path: `/s/${SL[0]}`, method: 'POST' }), { type: 'method_not_allowed', cacheable: false });
  const spoof = handleRender({ site: siteOf(0), page: pageOf(0), host: H, routeHost: 'evil.example.test', path: `/s/${SL[0]}` });
  assert.equal(spoof.status, 500);
  assert.equal(spoof.headers['cache-control'], 'no-store');
  assert.ok(!spoof.body.includes(NM[0]));
  const cross = handleRender({ site: siteOf(0), page: pageOf(1), host: H, path: `/s/${SL[0]}`, cache: createMemoryCache() });
  assert.equal(cross.status, 404);
  assert.equal(cross.headers['cache-control'], 'no-store');
  assert.ok(!cross.body.includes(NM[1]));
  const cache = createMemoryCache();
  for (const path of ['/../etc/passwd', `/s/${SL[0]}/%2e%2e/x`, '/x\u0000']) {
    const e = handleRender({ site: siteOf(0), page: pageOf(0), host: H, path, cache });
    assert.deepEqual(e, errorResponse(404));
  }
  assert.equal(cache.size(), 0);
});

test('sitemap and robots stay per site and exclude drafts, noindex and foreign pages', () => {
  for (let i = 0; i < 3; i++) {
    const site = siteOf(i);
    const pages = [pageOf(i), pageOf(i, { slug: 'about', title: 'درباره ' + NM[i], noindex: i === 2 }),
      pageOf(i, { slug: 'draft', status: 'draft' }), pageOf((i + 1) % 3, { slug: 'foreign' })];
    const xml = renderSitemap({ site, pages, host: H });
    assert.ok(xml.includes(`https://${H}/home</loc>`));
    assert.equal(xml.includes(`https://${H}/about</loc>`), i !== 2);
    assert.ok(!xml.includes('draft') && !xml.includes('foreign'));
    const robots = renderRobots({ site, host: H });
    assert.ok(robots.includes(`Sitemap: https://${H}/sitemap.xml`));
    assert.ok(renderRobots({ site, host: H, mode: 'preview' }).includes('Disallow: /'));
    assert.ok(!renderRobots({ site, host: H, mode: 'preview' }).includes('Sitemap'));
  }
});

test('shop archetype stays tenant-scoped with preview no-store, noindex, 404 and no payment gateway', async () => {
  const r = setup(), cache = createMemoryCache(), i = 2;
  const shopBody = '<main><h1>محصول فروشگاهی گاما</h1><p>دسته فروشگاهی گاما</p><p class="mve-price">456,000 تومان</p></main>';
  const page = pageOf(i, { title: 'فروشگاه گاما', asset_ids: [AID[i], AID[0], AID[1]] });
  const pub = handleRender({ site: siteOf(i), page, host: H, mode: 'public', path: `/s/${SL[i]}`, cache,
    assets: IDS.map((_, k) => asset(k)), mediaBase: M, body: shopBody });
  assert.equal(pub.status, 200);
  assert.equal(pub.headers['cache-control'], 'public, max-age=300, stale-while-revalidate=60');
  assert.equal(pub.headers['x-render-site'], IDS[i]);
  assert.ok(pub.body.includes('فروشگاه گاما') && pub.body.includes('محصول فروشگاهی گاما') && pub.body.includes('456,000 تومان'));
  assert.ok(pub.body.includes(`${M}/sites/${IDS[i]}/public/${AID[i]}/2/`));
  assert.ok(!pub.body.includes(AID[0]) && !pub.body.includes(AID[1]));
  assert.ok(!pub.body.includes(IDS[0]) && !pub.body.includes(IDS[1]));
  for (const foreign of [NM[0], NM[1]]) assert.ok(!pub.body.includes(foreign), foreign);
  for (const bad of ['زرین‌پال', 'zarinpal', 'stripe', 'payment_url', 'درگاه پرداخت']) {
    assert.ok(!pub.body.toLowerCase().includes(bad), bad);
  }
  const pre = handleRender({ site: siteOf(i), page, host: H, mode: 'preview', path: `/s/${SL[i]}`, cache,
    assets: IDS.map((_, k) => asset(k)), mediaBase: M, body: shopBody });
  assert.equal(pre.status, 200);
  assert.equal(pre.headers['cache-control'], 'private, no-store');
  assert.equal(pre.headers['x-cache'], undefined);
  assert.ok(pre.body.includes('content="noindex,nofollow"') && !pre.body.includes('index,follow'));
  assert.ok(pre.key.startsWith('preview|') && !cache.get(pre.key));
  const cross = handleRender({ site: siteOf(i), page: pageOf(0), host: H, path: `/s/${SL[i]}`, cache: createMemoryCache() });
  assert.equal(cross.status, 404);
  assert.equal(cross.headers['cache-control'], 'no-store');
  assert.ok(cross.body.includes('noindex') && !cross.body.includes(NM[0]) && !cross.body.includes('456,000'));
  const badPath = handleRender({ site: siteOf(i), page, host: H, path: `/s/${SL[i]}/../${SL[0]}`, cache: createMemoryCache() });
  assert.equal(badPath.status, 404);
  assert.equal(badPath.headers['cache-control'], 'no-store');
  assert.ok(badPath.body.includes('noindex') && !badPath.body.includes(NM[i]));
  assert.deepEqual(await r.resolve({ host: H, path: `/s/${SL[i]}/missing` }), { type: 'not_found', cacheable: false });
  assert.deepEqual(await r.resolve({ host: H, path: `/s/${SL[i]}`, method: 'POST' }), { type: 'method_not_allowed', cacheable: false });
});
