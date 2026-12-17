import test from 'node:test';
import assert from 'node:assert/strict';
import { publicSitePath, publicSiteUrl, SITE_REF_RE } from '../website-builder/panel/site-public-pages-url.js';

test('public site path and URL for repo sites', () => {
  assert.equal(publicSitePath('demo-shop'), 'sites/demo-shop/');
  assert.equal(publicSiteUrl('demo-shop'),
    'https://blackwhiteorg.github.io/market-validation-engine/sites/demo-shop/');
  assert.equal(publicSiteUrl('demo-corporate', { origin: 'https://x.test/', basePath: '/b/' }),
    'https://x.test/b/sites/demo-corporate/');
  assert.equal(SITE_REF_RE.test('demo-catalog'), true);
});

test('unsafe site refs are rejected', () => {
  for (const bad of ['../x', 'Demo', 'a/b', '', 'a'.repeat(64), 'site_a', null, undefined]) {
    assert.throws(() => publicSitePath(bad), /invalid_site_ref/);
    assert.throws(() => publicSiteUrl(bad), /invalid_site_ref/);
  }
});
