// Public host/path resolver (docs/renderer-architecture.md). Maps /s/{public_slug}/... to one
// site_id and its active published release. Preview paths never enter public lookup. Errors are
// identical 404 results with no existence detail. No network, DNS or token here.
const SLUG = /^[a-z0-9][a-z0-9-]{10,62}[a-z0-9]$/;
const SEG = /^[a-z0-9._-]{1,128}$/i;
const RESERVED = ['api', 'assets', 'health'];
const normHost = (h) => {
  if (typeof h !== 'string') return '';
  let s = h.trim().toLowerCase().replace(/\.$/, '');
  const m = s.match(/^(.*):(\d+)$/);
  if (m) s = m[1];
  if (!s || s.includes('/') || s.includes('\\') || s.includes('@') || s.includes(' ')) return '';
  return s;
};
const notFound = () => ({ type: 'not_found', cacheable: false });
function safePath(raw) {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 512) return null;
  if (!raw.startsWith('/')) return null;
  if (/%(?:2e|2f|5c)/i.test(raw) || /[\u0000-\u001f\u007f]/.test(raw) || raw.includes('\\')) return null;
  const clean = raw.split('?')[0].split('#')[0];
  if (clean.includes('//')) return null;
  const parts = clean.split('/').filter(Boolean).map((seg) => { try { const d = decodeURIComponent(seg); return /[\u0000-\u001f\u007f]/.test(d) ? null : d; } catch { return null; } });
  if (parts.some((seg) => seg === null)) return null;
  if (parts.some((seg) => seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\'))) return null;
  return '/' + parts.join('/');
}
export class ResolverError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function createMemoryRoutingStore() {
  const sites = new Map(), pages = new Map();
  const pkey = (siteId, releaseId, slug) => siteId + '|' + releaseId + '|' + slug;
  return {
    sites, pages,
    addSite(record) { sites.set(record.public_slug, record); },
    addPage(siteId, releaseId, slug, page) { pages.set(pkey(siteId, releaseId, slug), page); },
    async findPublicSite(publicSlug) { return sites.has(publicSlug) ? JSON.parse(JSON.stringify(sites.get(publicSlug))) : null; },
    async findPublishedPage(siteId, releaseId, pageSlug) { const p = pages.get(pkey(siteId, releaseId, pageSlug)); return p ? JSON.parse(JSON.stringify(p)) : null; },
  };
}
export function createHostResolver({ store, allowedHosts = ['sites.chabooksaz.ir'], now = () => new Date() } = {}) {
  if (!store) throw new Error('store required');
  const hosts = new Set(allowedHosts.map(normHost).filter(Boolean));
  async function resolve({ host, path, method = 'GET' } = {}) {
    if (!['GET', 'HEAD'].includes(String(method).toUpperCase())) return { type: 'method_not_allowed', cacheable: false };
    if (!hosts.has(normHost(host))) return notFound();
    const clean = safePath(path);
    if (!clean) return notFound();
    if (clean === '/preview' || clean.startsWith('/preview/')) return { type: 'preview', cacheable: false };
    const first = clean.split('/').filter(Boolean)[0];
    if (RESERVED.includes(first)) return notFound();
    if (!clean.startsWith('/s/')) return notFound();
    const rest = clean.slice(3).split('/').filter(Boolean);
    if (rest.length === 0 || !SLUG.test(rest[0])) return notFound();
    const publicSlug = rest[0];
    const pageParts = rest.slice(1);
    if (pageParts.some((seg) => !SEG.test(seg))) return notFound();
    const pageSlug = pageParts.length ? pageParts[pageParts.length - 1] : 'home';
    const site = await store.findPublicSite(publicSlug);
    const active = site && site.status === 'active' && !site.deleted_at && site.active_release_id;
    if (!active) return notFound();
    const release = site.release && site.release.id === site.active_release_id && site.release.status === 'published' && site.release.site_id === site.site_id;
    if (!release) return notFound();
    const page = await store.findPublishedPage(site.site_id, site.active_release_id, pageSlug);
    if (!page || page.status !== 'published' || page.site_id !== site.site_id) return notFound();
    return {
      type: 'page',
      site_id: site.site_id,
      public_slug: publicSlug,
      release_id: site.active_release_id,
      version_no: site.release.version_no,
      page_slug: pageSlug,
      page_path: clean,
      cache_key: normHost(host) + '|' + publicSlug + '|' + site.active_release_id + '|' + pageSlug,
      cacheable: true,
      headers: { 'x-robots-tag': 'index', 'cache-control': 'public, max-age=60' },
    };
  }
  return { resolve };
}
