// Public GitHub Pages path for a repo-stored site (ADR 0003, issue #664).
// The panel only accepts a safe site_ref; it never builds a path from user text.
export const SITE_REF_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function publicSitePath(siteRef) {
  if (typeof siteRef !== 'string' || !SITE_REF_RE.test(siteRef)) throw new Error('invalid_site_ref');
  return `sites/${siteRef}/`;
}

export function publicSiteUrl(siteRef, { origin = 'https://blackwhiteorg.github.io', basePath = '/market-validation-engine/' } = {}) {
  const path = publicSitePath(siteRef);
  const base = String(basePath).replace(/^\/+|\/+$/g, '');
  return `${String(origin).replace(/\/+$/, '')}/${base ? base + '/' : ''}${path}`;
}
