import { createWorkspaceService, createMemoryWorkspaceStore } from './workspace.mjs';
import { MVEAuth } from './supabase-auth.js';
const authHeaders = (auth, legacyToken = '') => {
  const a = auth || (typeof globalThis !== 'undefined' && globalThis.MVEAuth) || MVEAuth;
  let h = {};
  try { h = { ...((a?.apiHeaders?.() || a?.authHeaders?.()) || {}) }; } catch { h = {}; }
  if (legacyToken && !h.Authorization) h.Authorization = `Bearer ${legacyToken}`;
  return h;
};
async function resolveLegacyToken(getAccessToken) {
  try {
    if (typeof getAccessToken === 'function') return String((await getAccessToken()) || '').trim();
    const g = globalThis;
    if (typeof g.MVE_GET_ACCESS_TOKEN === 'function') return String((await g.MVE_GET_ACCESS_TOKEN()) || '').trim();
  } catch {}
  return '';
}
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
function siteUpdateError(s) {
  if (s === 422) return fail('validation_failed', 'اطلاعات واردشده معتبر نیست.', 0, s);
  if (s === 409) return fail('conflict', 'وضعیت سایت هم‌زمان تغییر کرده است؛ دوباره تلاش کنید.', 1, s);
  return httpError(s);
}
const SITE_STATUSES = new Set(['draft', 'active', 'archived']);
export const canEditSite = (role) => !role || role === 'owner' || role === 'editor';
export function parseSitePatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw fail('invalid_patch', 'تغییرات سایت معتبر نیست.');
  const keys = Object.keys(patch), out = {};
  if (!keys.length) throw fail('invalid_patch', 'دست‌کم یک مورد برای تغییر وارد کنید.');
  if (keys.some((k) => k !== 'name' && k !== 'status')) throw fail('invalid_patch', 'فقط نام و وضعیت سایت قابل تغییر است.');
  if ('name' in patch) {
    if (typeof patch.name !== 'string') throw fail('invalid_name', 'نام سایت لازم است.');
    const name = patch.name.trim();
    if (!name) throw fail('invalid_name', 'نام سایت لازم است.');
    if (name.length > 80 || /[\u0000-\u001f\u007f]/.test(name)) throw fail('invalid_name', 'نام سایت معتبر نیست.');
    out.name = name;
  }
  if ('status' in patch) {
    if (typeof patch.status !== 'string' || !SITE_STATUSES.has(patch.status)) throw fail('invalid_status', 'وضعیت سایت معتبر نیست.');
    out.status = patch.status;
  }
  return out;
}
const bad = (m) => fail('invalid_response', m, 1);
const webUrl = (raw) => { try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? u.href : null; } catch { return null; } };
const str = (v) => typeof v === 'string' ? v : '';
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
function cleanOrder(o, sid) {
  if (!o || typeof o !== 'object' || typeof o.id !== 'string' || o.site_id !== sid) return null;
  return {
    id: o.id, site_id: sid, public_ref: str(o.public_ref),
    status: str(o.status), total_amount: num(o.total_amount), currency: str(o.currency) || 'IRR',
    customer_name: str(o.customer_name), customer_contact: str(o.customer_contact),
    note: str(o.note), created_at: str(o.created_at), updated_at: str(o.updated_at), items: []
  };
}
function cleanItem(it, sid, orderIds) {
  if (!it || typeof it !== 'object' || typeof it.id !== 'string' || it.site_id !== sid) return null;
  if (typeof it.order_id !== 'string' || !orderIds.has(it.order_id)) return null;
  return {
    id: it.id, site_id: sid, order_id: it.order_id, product_id: str(it.product_id),
    title: str(it.title_snapshot), quantity: num(it.quantity), unit_price: num(it.unit_price),
    created_at: str(it.created_at)
  };
}

const LIVE_API_BASE = '/functions/v1/website-builder-api';
function resolveBaseUrl(baseUrl, fallback = LIVE_API_BASE) {
  let value = typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : '';
  if (!value) {
    try {
      const g = globalThis;
      const meta = g.document?.querySelector?.('meta[name="website-builder-api-base"]')?.content;
      value = String(g.MVE_WEBSITE_BUILDER_API_BASE || meta || '').trim();
    } catch { value = ''; }
  }
  return (value || fallback).replace(/\/+$/, '');
}
export function createWorkspaceApi({ baseUrl, fetchImpl = globalThis.fetch, auth = null, getAccessToken } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required');
  const root = resolveBaseUrl(baseUrl, (auth || typeof getAccessToken === 'function') ? LIVE_API_BASE : '/api/v1');
  async function req(method, path, pv, opts = {}) {
    const headers = { Accept: 'application/json', ...authHeaders(auth, await resolveLegacyToken(getAccessToken)) }, init = { method, credentials: 'omit', headers };
    if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    let res, data = null;
    try { res = await fetchImpl(root + path, init); } catch { throw fail('network_error', 'ارتباط برقرار نشد.', 1); }
    try { data = await res.json(); } catch {}
    if (!res.ok) throw opts.errorMode === 'site_update' ? siteUpdateError(res.status) : httpError(res.status, pv);
    return data;
  }
  const sp = (id) => `/sites/${encodeURIComponent(cleanId(id))}`;
  const rp = (id, rid) => `${sp(id)}/previews/${encodeURIComponent(cleanId(rid, 'شناسه نسخه'))}`;
  return {
    async getSite(id) {
      const s = (await req('GET', sp(id)))?.site;
      if (!s || s.id !== cleanId(id) || typeof s.name !== 'string' || typeof s.site_type !== 'string' || typeof s.status !== 'string') throw bad('پاسخ سایت ناقص بود.');
      const out = { id: s.id, name: s.name, site_type: s.site_type, status: s.status, public_slug: typeof s.public_slug === 'string' ? s.public_slug : null, updated_at: typeof s.updated_at === 'string' ? s.updated_at : null };
      if (typeof s.role === 'string' && s.role) out.role = s.role;
      return out;
    },
    async updateSite(id, patch) {
      const sid = cleanId(id);
      const body = parseSitePatch(patch);
      const s = (await req('PATCH', sp(sid), 0, { body, errorMode: 'site_update' }))?.site;
      if (!s || s.id !== sid || typeof s.name !== 'string' || typeof s.site_type !== 'string' || !SITE_STATUSES.has(s.status)) throw bad('پاسخ سایت ناقص بود.');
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
    async getOrders(id) {
      const sid = cleanId(id);
      const d = await req('GET', `${sp(sid)}/orders`);
      if (!Array.isArray(d?.data)) throw bad('پاسخ سفارش‌ها ناقص بود.');
      const orders = d.data.map((o) => cleanOrder(o, sid)).filter(Boolean);
      const ids = new Set(orders.map((o) => o.id));
      let items = [], itemsAvailable = true;
      try {
        const ir = await req('GET', `${sp(sid)}/order_items`);
        if (Array.isArray(ir?.data)) items = ir.data.map((it) => cleanItem(it, sid, ids)).filter(Boolean);
        else itemsAvailable = false;
      } catch (e) {
        if (e && (e.status === 403 || e.status === 404 || e.status === 405 || e.status === 501)) itemsAvailable = false;
        else throw e;
      }
      for (const o of orders) o.items = items.filter((it) => it.order_id === o.id);
      return { orders, itemsAvailable };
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

export function createWorkspaceController({ api, releaseId = '', onChange = () => {}, role = '', confirm = null } = {}) {
  const GONE = new Set([403, 404, 405, 501]);
  const fixedRole = typeof role === 'string' ? role.trim() : '';
  const confirmFn = typeof confirm === 'function' ? confirm : typeof globalThis.confirm === 'function' ? globalThis.confirm : null;
  let st;
  const init = (x = {}) => { st = { phase: 'idle', siteId: '', site: null, role: fixedRole, canEdit: canEditSite(fixedRole), tasks: [], orders: [], workspace: null, sections: {}, releaseId: '', previewMeta: { phase: 'idle' }, preview: null, previewError: null, previewBusy: false, updateBusy: false, updateError: null, updateNotice: null, error: null, ...x }; };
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
    const effectiveRole = fixedRole || (typeof site.role === 'string' ? site.role.trim() : '');
    const loadOrders = site.site_type === 'shop' && typeof api.getOrders === 'function';
    const [s, p, t, o] = await Promise.all([opt(() => api.getSettings(siteId)), opt(() => api.getPages(siteId)), opt(() => api.getTasks(siteId)), loadOrders ? opt(() => api.getOrders(siteId)) : Promise.resolve({ state: 'not_applicable' })]);
    const store = createMemoryWorkspaceStore({ sites: [site], memberships: { [`${site.id}|panel`]: 'viewer' }, settings: s.state === 'ready' ? { [site.id]: s.value.values } : {}, pages: p.state === 'ready' ? { [site.id]: p.value } : {} });
    const orderList = o.state === 'ready' && Array.isArray(o.value?.orders) ? o.value.orders : [];
    st = { ...st, phase: 'ready', site, role: effectiveRole, canEdit: canEditSite(effectiveRole), tasks: t.state === 'ready' ? t.value : [], orders: orderList, workspace: await createWorkspaceService({ store }).getWorkspace({ userId: 'panel', siteId }), sections: { settings: s.state === 'ready' ? { state: 'ready', version: s.value.version } : s, pages: p, tasks: t, orders: o } }; emit();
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
  const setUpdateError = (e) => {
    st = { ...st, updateBusy: false, updateNotice: null, updateError: { code: e?.code || 'error', message: e?.message || 'به‌روزرسانی انجام نشد.' } };
    emit();
  };
  const replaceSite = (updated) => {
    const next = { ...(st.site || {}), ...updated };
    const ws = st.workspace ? { ...st.workspace, site: { ...(st.workspace.site || {}), ...updated } } : st.workspace;
    st = { ...st, site: next, workspace: ws };
  };
  const STATUS_CONFIRM = {
    active: 'سایت فعال شود و لینک عمومی آن نمایش داده شود؟',
    archived: 'سایت بایگانی شود؟',
    draft: 'سایت به پیش‌نویس برگردد؟'
  };
  async function sendPatch(body, notice) {
    st = { ...st, updateBusy: true, updateError: null, updateNotice: null }; emit();
    try {
      const updated = await api.updateSite(st.siteId, body);
      replaceSite(updated);
      st = { ...st, updateBusy: false, updateNotice: notice }; emit();
      return updated;
    } catch (e) { setUpdateError(e); return null; }
  }
  const canStart = () => st.phase === 'ready' && !st.updateBusy && !!st.site && canEditSite(st.role);
  async function renameSite(name) {
    if (!canStart()) { if (!!st.site && !canEditSite(st.role)) setUpdateError(fail('forbidden', 'دسترسی ندارید.', 0, 403)); return null; }
    let body;
    try { body = parseSitePatch({ name }); } catch (e) { setUpdateError(e); return null; }
    return sendPatch(body, 'نام سایت ذخیره شد.');
  }
  async function changeStatus(status, opts = {}) {
    if (!canStart()) { if (!!st.site && !canEditSite(st.role)) setUpdateError(fail('forbidden', 'دسترسی ندارید.', 0, 403)); return null; }
    let body;
    try { body = parseSitePatch({ status }); } catch (e) { setUpdateError(e); return null; }
    const message = STATUS_CONFIRM[body.status], fn = typeof opts.confirm === 'function' ? opts.confirm : confirmFn;
    let ok = false;
    if (fn) { try { ok = fn(message) === true; } catch { ok = false; } }
    if (!ok) return null;
    const notice = body.status === 'active' ? 'سایت فعال شد و لینک عمومی آن آماده است.' : body.status === 'archived' ? 'سایت بایگانی شد.' : 'سایت به پیش‌نویس برگشت.';
    return sendPatch(body, notice);
  }
  return { getState: snap, load, issuePreview, renameSite, changeStatus };
}
