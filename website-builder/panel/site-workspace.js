import { createWorkspaceService, createMemoryWorkspaceStore } from './workspace.mjs';
const fail = (code, message, retryable, status) => Object.assign(new Error(message), { code, retryable: !!retryable, status: status || 0 });
export const cleanId = (v, f = 'شناسه سایت') => {
  if (typeof v !== 'string' || !v.trim() || v.trim().length > 128 || /[\u0000-\u001f\u007f/?#]/.test(v)) throw fail('invalid_id', `${f} معتبر نیست.`);
  return v.trim();
};
function httpError(s, pv) {
  if (s === 401) return fail('unauthenticated', 'نشست شما معتبر نیست.', 0, s);
  if (s === 403) return fail('forbidden', 'دسترسی ندارید.', 0, s);
  if (s === 404) return fail('not_found', pv ? 'این نسخه برای پیش‌نمایش در دسترس نیست.' : 'این سایت پیدا نشد.', 0, s);
  if (s === 409) return fail('conflict', 'این نسخه آماده پیش‌نمایش نیست.', 1, s);
  if (s === 429) return fail('rate_limited', 'درخواست زیاد است؛ کمی بعد تلاش کنید.', 1, s);
  return s >= 500 ? fail('server_error', 'سرور موقتاً در دسترس نیست.', 1, s) : fail('request_failed', 'درخواست انجام نشد.', 0, s);
}
const bad = (m) => fail('invalid_response', m, 1);
const webUrl = (raw) => { try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };

export function createWorkspaceApi({ baseUrl = '/api/v1', fetchImpl = globalThis.fetch, getCsrfToken = () => '' } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required');
  const root = String(baseUrl).replace(/\/$/, '');
  async function req(method, path, pv) {
    const headers = { Accept: 'application/json' }, init = { method, credentials: 'include', headers };
    if (method !== 'GET') { const t = String(getCsrfToken?.() || '').trim(); if (t) headers['X-CSRF-Token'] = t; }
    let res, data = null;
    try { res = await fetchImpl(root + path, init); } catch { throw fail('network_error', 'ارتباط برقرار نشد.', 1); }
    try { data = await res.json(); } catch {}
    if (!res.ok) throw httpError(res.status, pv);
    return data;
  }
  const sp = (id) => `/sites/${encodeURIComponent(cleanId(id))}`;
  const rp = (id, rid) => `${sp(id)}/previews/${encodeURIComponent(cleanId(rid, 'شناسه نسخه'))}`;
  return {
    async getSite(id) {
      const s = (await req('GET', sp(id)))?.site;
      if (!s || s.id !== cleanId(id) || typeof s.name !== 'string' || typeof s.site_type !== 'string' || typeof s.status !== 'string') throw bad('پاسخ سایت ناقص بود.');
      return { id: s.id, name: s.name, site_type: s.site_type, status: s.status, public_slug: typeof s.public_slug === 'string' ? s.public_slug : null, updated_at: typeof s.updated_at === 'string' ? s.updated_at : null };
    },
    async getSettings(id) {
      const s = (await req('GET', `${sp(id)}/settings`))?.settings;
      if (!s || !s.settings_json || typeof s.settings_json !== 'object' || Array.isArray(s.settings_json)) throw bad('پاسخ تنظیمات ناقص بود.');
      return { values: s.settings_json, version: Number.isInteger(s.version) ? s.version : null };
    },
    async getPages(id) {
      const d = (await req('GET', `${sp(id)}/pages`))?.data;
      if (!Array.isArray(d)) throw bad('پاسخ صفحه‌ها ناقص بود.');
      return d.filter((p) => p && typeof p.id === 'string' && typeof p.title === 'string').map((p) => ({ id: p.id, slug: typeof p.slug === 'string' ? p.slug : '', title: p.title, status: typeof p.status === 'string' ? p.status : 'draft', order: p.order ?? null }));
    },
    async getTasks(id) {
      const d = (await req('GET', `${sp(id)}/tasks`))?.data;
      if (!Array.isArray(d)) throw bad('پاسخ درخواست‌ها ناقص بود.');
      return d.filter((t) => t && typeof t.id === 'string').map((t) => ({ id: t.id, status: typeof t.status === 'string' ? t.status : '', created_at: typeof t.created_at === 'string' ? t.created_at : null }));
    },
    async getPreview(id, rid) {
      const p = (await req('GET', rp(id, rid), 1))?.preview;
      if (!p || p.release_id !== rid || typeof p.status !== 'string') throw bad('پاسخ پیش‌نمایش ناقص بود.');
      return { release_id: p.release_id, version_no: p.version_no ?? null, status: p.status, expires_at: typeof p.expires_at === 'string' ? p.expires_at : null };
    },
    async issuePreviewToken(id, rid) {
      const p = (await req('POST', `${rp(id, rid)}/token`, 1))?.preview, url = webUrl(p?.preview_url);
      if (!p || p.release_id !== rid || !url || typeof p.expires_at !== 'string' || p.noindex !== true) throw bad('پاسخ لینک پیش‌نمایش ناقص بود.');
      return { release_id: p.release_id, version_no: p.version_no ?? null, preview_url: url, expires_at: p.expires_at, noindex: true };
    },
  };
}

export function createWorkspaceController({ api, releaseId = '', onChange = () => {} } = {}) {
  const GONE = new Set([403, 404, 405, 501]);
  let st;
  const init = (x = {}) => { st = { phase: 'idle', siteId: '', site: null, tasks: [], workspace: null, sections: {}, releaseId: '', previewMeta: { phase: 'idle' }, preview: null, previewError: null, previewBusy: false, error: null, ...x }; };
  init();
  const snap = () => JSON.parse(JSON.stringify(st)), emit = () => onChange(snap());
  const opt = async (fn) => { try { return { state: 'ready', value: await fn() }; } catch (e) { return { state: GONE.has(e.status) ? 'unavailable' : 'error', message: e.message }; } };
  async function load(id, release = releaseId) {
    let siteId;
    try { siteId = cleanId(id); } catch (e) { init({ phase: 'invalid', error: { message: e.message } }); emit(); return snap(); }
    let rid = '';
    try { rid = release ? cleanId(release, 'شناسه نسخه') : ''; } catch {}
    init({ phase: 'loading', siteId, releaseId: rid }); emit();
    let site;
    try { site = await api.getSite(siteId); }
    catch (e) { init({ ...st, phase: 'error', error: { code: e.code || 'error', message: e.message || 'مشکلی پیش آمد.', retryable: e.retryable === true } }); emit(); return snap(); }
    const [s, p, t] = await Promise.all([opt(() => api.getSettings(siteId)), opt(() => api.getPages(siteId)), opt(() => api.getTasks(siteId))]);
    const store = createMemoryWorkspaceStore({ sites: [site], memberships: { [`${site.id}|panel`]: 'viewer' }, settings: s.state === 'ready' ? { [site.id]: s.value.values } : {}, pages: p.state === 'ready' ? { [site.id]: p.value } : {} });
    st = { ...st, phase: 'ready', site, tasks: t.state === 'ready' ? t.value : [], workspace: await createWorkspaceService({ store }).getWorkspace({ userId: 'panel', siteId }), sections: { settings: s.state === 'ready' ? { state: 'ready', version: s.value.version } : s, pages: p, tasks: t } }; emit();
    if (rid && typeof api.getPreview === 'function') {
      st = { ...st, previewMeta: { phase: 'loading' } }; emit();
      try { st = { ...st, previewMeta: { phase: 'ready', data: await api.getPreview(siteId, rid) } }; }
      catch (e) { st = { ...st, previewMeta: { phase: GONE.has(e.status) ? 'unavailable' : 'error', message: e.message } }; }
      emit();
    }
    return snap();
  }
  async function issuePreview() {
    if (st.previewBusy || st.phase !== 'ready' || !st.releaseId) return null;
    st = { ...st, previewBusy: true, previewError: null }; emit();
    try { const preview = await api.issuePreviewToken(st.siteId, st.releaseId); st = { ...st, previewBusy: false, preview }; emit(); return preview; }
    catch (e) { st = { ...st, previewBusy: false, previewError: e.message || 'لینک پیش‌نمایش ساخته نشد.' }; emit(); return null; }
  }
  return { getState: snap, load, issuePreview };
}
