// Template persistence and dashboard sync for the site-creation flow (#408).
// Uses the live website-builder-api Settings contract (GET/PUT /sites/{site_id}/settings) and GET /sites.
// Auth uses a Supabase Auth Bearer token; no session cookie or CSRF header is used.
import { TEMPLATES } from './site-creation-wizard.js';

const fail = (code, message, retryable = false, status = 0) => Object.assign(new Error(message), { code, retryable, status });
const templateById = (id) => TEMPLATES.find((t) => t.template_id === id);
const cleanSiteId = (siteId) => {
  if (typeof siteId !== 'string' || !siteId.trim() || siteId.length > 128 || /[\u0000-\u001f\u007f/?#]/.test(siteId)) {
    throw fail('invalid_site_id', 'شناسه سایت معتبر نیست.');
  }
  return siteId.trim();
};
function mapHttpError(status, code) {
  if (status === 401) return fail('unauthenticated', 'نشست شما معتبر نیست. دوباره وارد شوید.', false, status);
  if (status === 403 || status === 404) return fail('forbidden', 'این بخش برای شما باز نیست یا سایت پیدا نشد.', false, status);
  if (status === 409) return fail('settings_conflict', 'تنظیمات سایت هم‌زمان تغییر کرده است. صفحه را تازه کنید و دوباره تلاش کنید.', true, status);
  if (status === 422) return fail('validation_failed', 'اطلاعات تنظیمات معتبر نیست.', false, status);
  if (status === 429) return fail('rate_limited', 'درخواست زیاد است. کمی بعد دوباره تلاش کنید.', true, status);
  if (status >= 500) return fail('server_error', 'سرور موقتاً در دسترس نیست. دوباره تلاش کنید.', true, status);
  return fail(code || 'request_failed', 'درخواست انجام نشد. دوباره تلاش کنید.', false, status);
}
const LIVE_API_BASE = '/functions/v1/website-builder-api';
function resolveBaseUrl(baseUrl) {
  let value = typeof baseUrl === 'string' && baseUrl.trim() ? baseUrl.trim() : '';
  if (!value) {
    try {
      const g = globalThis;
      const meta = g.document?.querySelector?.('meta[name="website-builder-api-base"]')?.content;
      value = String(g.MVE_WEBSITE_BUILDER_API_BASE || meta || '').trim();
    } catch { value = ''; }
  }
  return (value || LIVE_API_BASE).replace(/\/+$/, '');
}
async function resolveAccessToken(getAccessToken) {
  try {
    if (typeof getAccessToken === 'function') return String((await getAccessToken()) || '').trim();
    const g = globalThis;
    if (typeof g.MVE_GET_ACCESS_TOKEN === 'function') return String((await g.MVE_GET_ACCESS_TOKEN()) || '').trim();
    if (typeof g.MVEAuth?.getSession === 'function') {
      const s = g.MVEAuth.getSession();
      if (s?.access_token) return String(s.access_token).trim();
    }
    const raw = g.localStorage?.getItem?.('mve_supabase_session_v1');
    if (raw) { const s = JSON.parse(raw); if (s?.access_token) return String(s.access_token).trim(); }
  } catch { /* token is optional at this layer; the API returns 401 when absent */ }
  return '';
}
function makeRequester({ baseUrl, fetchImpl = globalThis.fetch, getAccessToken } = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl is required');
  const root = resolveBaseUrl(baseUrl);
  return async function request(method, path, body) {
    const headers = { Accept: 'application/json' };
    const token = await resolveAccessToken(getAccessToken);
    if (token) headers.Authorization = `Bearer ${token}`;
    const init = { method, credentials: 'omit', headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try { res = await fetchImpl(root + path, init); }
    catch { throw fail('network_error', 'ارتباط برقرار نشد. اتصال خود را بررسی کنید و دوباره تلاش کنید.', true); }
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) throw mapHttpError(res.status, data?.error?.code);
    return data;
  };
}

// Adapter for Settings contract: GET returns {settings:{settings_json,version,...}}; PUT accepts {settings_json, expected_version?}.
export function createTemplateSettingsApi(options = {}) {
  const request = makeRequester(options);
  return {
    async getSettings(siteId) {
      const id = cleanSiteId(siteId);
      const data = await request('GET', `/sites/${encodeURIComponent(id)}/settings`);
      const settings = data?.settings;
      if (!settings || typeof settings !== 'object' || !settings.settings_json || typeof settings.settings_json !== 'object' || Array.isArray(settings.settings_json) || !Number.isInteger(settings.version) || settings.version < 1) {
        throw fail('invalid_response', 'پاسخ تنظیمات سایت کامل نبود. دوباره تلاش کنید.', true);
      }
      return settings;
    },
    async saveTemplate(siteId, templateId) {
      const id = cleanSiteId(siteId);
      if (!templateById(templateId)) throw fail('invalid_template', 'قالب انتخاب‌شده معتبر نیست.');
      const current = await this.getSettings(id);
      const settingsJson = { ...current.settings_json, template_id: templateId };
      const data = await request('PUT', `/sites/${encodeURIComponent(id)}/settings`, {
        settings_json: settingsJson,
        expected_version: current.version,
      });
      const saved = data?.settings;
      if (!saved || typeof saved !== 'object' || saved.settings_json?.template_id !== templateId || !Number.isInteger(saved.version)) {
        throw fail('invalid_response', 'پاسخ ذخیره تنظیمات کامل نبود. دوباره تلاش کنید.', true);
      }
      const reloaded = await this.getSettings(id);
      if (reloaded.settings_json?.template_id !== templateId || reloaded.version < saved.version) {
        throw fail('invalid_response', 'قالب ذخیره‌شده در تنظیمات سایت بازخوانی نشد. دوباره تلاش کنید.', true);
      }
      return { site_id: id, template_id: templateId, settings: reloaded, version: reloaded.version };
    },
  };
}

// Persists the template chosen in the wizard after site creation. It never creates a site, so retries cannot duplicate it.
export async function persistCreatedSiteTemplate({ site, api } = {}) {
  if (!site || typeof site !== 'object' || typeof site.id !== 'string' || !site.id) {
    throw fail('invalid_site', 'سایت ساخته‌شده معتبر نیست.');
  }
  if (!templateById(site.template_id)) throw fail('invalid_template', 'قالب انتخاب‌شده معتبر نیست.');
  if (!api || typeof api.saveTemplate !== 'function') throw new TypeError('api.saveTemplate is required');
  const saved = await api.saveTemplate(site.id, site.template_id);
  return { ...site, template_id: saved.template_id, settings_version: saved.version };
}

// Adapter for dashboard list: GET /sites with pagination, same response shape as dashboard.js.
export function createDashboardApi(options = {}) {
  const request = makeRequester(options);
  return {
    async listSites({ page = 1, perPage = 12 } = {}) {
      if (!Number.isInteger(page) || page < 1) throw fail('invalid_request', 'شماره صفحه معتبر نیست.');
      if (!Number.isInteger(perPage) || perPage < 1 || perPage > 50) throw fail('invalid_request', 'تعداد نمایش معتبر نیست.');
      const data = await request('GET', `/sites?page=${page}&per_page=${perPage}`);
      if (!data || !Array.isArray(data.data)) throw fail('invalid_response', 'پاسخ فهرست سایت‌ها کامل نبود. دوباره تلاش کنید.', true);
      const sites = data.data.filter((s) => s && typeof s.id === 'string' && typeof s.name === 'string');
      const meta = data.page && typeof data.page === 'object' ? data.page : {};
      const pages = Number(meta.total_pages) > 0 ? Number(meta.total_pages) : 1;
      return { sites, page: Number(meta.page) > 0 ? Number(meta.page) : page, pages };
    },
  };
}

// Connects the wizard's `mve:site-created` event to the dashboard list. The server response is the source of truth.
export function createDashboardSync({ api, eventTarget = globalThis.window, onChange = () => {}, perPage = 12 } = {}) {
  if (!api || typeof api.listSites !== 'function') throw new TypeError('api.listSites is required');
  if (!eventTarget || typeof eventTarget.addEventListener !== 'function') throw new TypeError('eventTarget.addEventListener is required');
  let active = false;
  let inflight = null;
  async function sync(page = 1) {
    if (inflight) return inflight;
    inflight = (async () => {
      try {
        const result = await api.listSites({ page, perPage });
        const seen = new Set();
        const sites = result.sites.filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
        const out = { ...result, sites };
        onChange(out);
        return out;
      } finally { inflight = null; }
    })();
    return inflight;
  }
  function onSiteCreated(event) {
    if (!active) return;
    const created = event?.detail;
    sync(1).then((result) => {
      if (created && typeof created.id === 'string' && !result.sites.some((s) => s.id === created.id)) {
        // Server list is authoritative; report a refresh hint instead of inventing a row.
        onChange({ ...result, missing_created_id: created.id });
      }
    }).catch(() => {});
  }
  return {
    start() { if (!active) { active = true; eventTarget.addEventListener('mve:site-created', onSiteCreated); } },
    stop() { if (active) { active = false; eventTarget.removeEventListener('mve:site-created', onSiteCreated); } },
    sync,
  };
}
