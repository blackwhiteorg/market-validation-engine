import { readPanelConfig, PUBLIC_PANEL_REDIRECT_URL } from './config.js';

const STORE_KEY = 'mve_supabase_session_v1';
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function readAuthConfig(win = globalThis.window || globalThis) {
  const cfg = readPanelConfig(win);
  return { url: cfg.supabaseUrl, anonKey: cfg.supabaseAnonKey };
}
// Email links (signup confirmation, password reset) must always return to the deployed
// panel (#871). Reading the browser origin sent user links to localhost, and Supabase
// Auth fell back to its site_url when redirect_to was not an allowed URL.
export function resolveAuthRedirect(win = globalThis.window || globalThis) {
  try {
    const cfg = readPanelConfig(win);
    return String(cfg.authRedirectUrl || PUBLIC_PANEL_REDIRECT_URL);
  } catch { return PUBLIC_PANEL_REDIRECT_URL; }
}
// Supabase Auth rejects passwords shorter than 6 characters. This product stage accepts
// any non-empty password, so a short one gets a fixed suffix. Sign-in and password reset
// apply the same suffix, so the user always types the same password.
export const SHORT_PASSWORD_SUFFIX = '#wbpad';
export function authPassword(password) {
  const p = String(password ?? '');
  if (!p) throw Object.assign(new Error('گذرواژه را وارد کنید.'), { code: 'password_required', status: 400 });
  return p.length >= 6 ? p : p + SHORT_PASSWORD_SUFFIX;
}
export function normalizePhone(raw, defaultCountryCode = '+98') {
  const ascii = String(raw ?? '').replace(/[\u06F0-\u06F9\u0660-\u0669]/g, ch => String(ch.charCodeAt(0) & 0xf)).trim();
  if (!ascii) return '';
  let s = ascii.replace(/[\s()\-.]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  s = s.startsWith('+') ? '+' + s.slice(1).replace(/\D/g, '') : s.replace(/\D/g, '');
  if (!s || s === '+') return '';
  if (s.startsWith('+')) return /^\+\d{8,15}$/.test(s) ? s : '';
  const cc = defaultCountryCode.startsWith('+') ? defaultCountryCode : '+' + defaultCountryCode.replace(/\D/g, '');
  if (s.startsWith('0')) s = cc + s.slice(1);
  else if (s.startsWith(cc.slice(1)) && s.length >= 12) s = '+' + s;
  else s = cc + s;
  return /^\+\d{8,15}$/.test(s) ? s : '';
}
// One field accepts either an email address or a mobile number.
export function normalizeIdentifier(raw) {
  const s = String(raw ?? '').trim();
  if (!s) return { kind: '', value: '' };
  if (s.includes('@')) {
    const email = s.toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? { kind: 'email', value: email } : { kind: '', value: '' };
  }
  const phone = normalizePhone(s);
  return phone ? { kind: 'phone', value: phone } : { kind: '', value: '' };
}
export function createSupabaseAuth({ url = '', anonKey = '', fetchImpl = globalThis.fetch, storage = globalThis.localStorage, redirectTo = '', now = () => Date.now() } = {}) {
  let base = String(url || '').replace(/\/+$/, ''), key = String(anonKey || '').trim(), session = null;
  const configured = () => { try { const u = new URL(base); return !!key && /^https?:\/\//.test(base) && !!u.host && !u.username && !u.password; } catch { return false; } };
  const readStore = () => { try { const v = JSON.parse(storage?.getItem?.(STORE_KEY) || 'null'); return v && typeof v.access_token === 'string' ? v : null; } catch { return null; } };
  const writeStore = v => { try { v ? storage?.setItem?.(STORE_KEY, JSON.stringify(v)) : storage?.removeItem?.(STORE_KEY); } catch {} };
  const save = (data, prev) => {
    if (!data || typeof data.access_token !== 'string' || !data.access_token) return null;
    const expiresIn = Number(data.expires_in) > 0 ? Number(data.expires_in) : 3600;
    session = { access_token: data.access_token, refresh_token: typeof data.refresh_token === 'string' ? data.refresh_token : (prev?.refresh_token || ''), expires_at: Number(data.expires_at) > 0 ? Number(data.expires_at) * 1000 : now() + expiresIn * 1000, user: data.user && typeof data.user === 'object' ? data.user : (prev?.user || null) };
    writeStore(session); return session;
  };
  const clear = () => { session = null; writeStore(null); };
  const pubHeaders = () => { const h = { apikey: key, Accept: 'application/json' }; if (JWT.test(key)) h.Authorization = `Bearer ${key}`; return h; };
  const request = async (method, path, { body, token, query } = {}) => {
    if (!configured()) throw Object.assign(new Error('سرویس ورود موقتاً در دسترس نیست.'), { code: 'auth_unconfigured', status: 0 });
    const headers = pubHeaders();
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (token) headers.Authorization = `Bearer ${token}`;
    let res;
    try { res = await fetchImpl(`${base}/auth/v1${path}${query ? `?${new URLSearchParams(query)}` : ''}`, { method, headers, credentials: 'omit', body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch { throw Object.assign(new Error('ارتباط برقرار نشد.'), { code: 'network_error', status: 0 }); }
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok) {
      const code = data?.error_code || data?.code || data?.error || 'auth_failed';
      const map = { invalid_credentials: 'ایمیل یا گذرواژه درست نیست.', user_already_exists: 'این شناسه قبلاً ثبت شده است.', email_exists: 'این ایمیل قبلاً ثبت شده است.', phone_exists: 'این شماره موبایل قبلاً ثبت شده است.', email_not_confirmed: 'ورود با این حساب هنوز در سرور باز نشده است.', over_request_rate_limit: 'کمی بعد دوباره تلاش کنید.' };
      throw Object.assign(new Error(map[code] || data?.msg || data?.message || data?.error_description || 'درخواست ورود انجام نشد.'), { code, status: res.status });
    }
    return data;
  };
  if (!storage) { try { storage = globalThis.localStorage; } catch {} }
  session = readStore();
  const api = {
    isConfigured: configured,
    getSession: () => (session ? { ...session } : null),
    async restore() {
      if (!configured()) return null;
      session = session || readStore();
      if (!session) return null;
      if (session.expires_at && now() < session.expires_at - 30000) {
        try {
          const user = await request('GET', '/user', { token: session.access_token });
          session.user = user; writeStore(session);
          return { ...session };
        } catch (e) { if (e.status !== 401) return { ...session }; }
      }
      if (session.refresh_token) {
        try {
          const data = await request('POST', '/token', { query: { grant_type: 'refresh_token' }, body: { refresh_token: session.refresh_token } });
          return save(data, session) ? { ...session } : null;
        } catch {}
      }
      clear();
      return null;
    },
    // Immediate signup (owner decision, 2026-12-20): email or mobile, no confirmation step.
    // Email links stay pinned to the published panel (#871), but only for password recovery.
    async signUp({ email, phone, identifier, password, display_name: displayName } = {}) {
      const id = normalizeIdentifier(identifier ?? email ?? phone ?? '');
      if (!id.kind) throw Object.assign(new Error('ایمیل یا شماره موبایل را درست وارد کنید.'), { code: 'invalid_identifier', status: 400 });
      const body = { password: authPassword(password), data: { display_name: displayName || '' } };
      if (id.kind === 'email') body.email = id.value;
      else body.phone = id.value;
      let data;
      try {
        data = await request('POST', '/signup', {
          body,
          query: id.kind === 'email' && redirectTo ? { redirect_to: redirectTo } : undefined,
        });
      } catch (e) {
        if (e.code === 'user_already_exists' || e.code === 'phone_exists' || e.code === 'email_exists') {
          e.message = id.kind === 'phone' ? 'این شماره موبایل قبلاً ثبت شده است.' : 'این ایمیل قبلاً ثبت شده است.';
        }
        throw e;
      }
      if (data?.access_token) save(data);
      if (session?.access_token) return { session: { ...session }, user: data?.user || null, needsVerification: false };
      try {
        const signed = await api.signIn({ identifier: id.value, password });
        return { session: { ...signed }, user: data?.user || null, needsVerification: false };
      } catch (e) {
        return { session: null, user: data?.user || null, needsVerification: true, error: e };
      }
    },
    async signIn({ email, phone, identifier, password } = {}) {
      const id = normalizeIdentifier(identifier ?? email ?? phone ?? '');
      if (!id.kind) throw Object.assign(new Error('ایمیل یا شماره موبایل را درست وارد کنید.'), { code: 'invalid_identifier', status: 400 });
      const body = { password: authPassword(password) };
      if (id.kind === 'email') body.email = id.value;
      else body.phone = id.value;
      const data = await request('POST', '/token', { query: { grant_type: 'password' }, body });
      save(data);
      return { ...session };
    },
    async signOut() {
      const prev = session;
      try { if (prev?.access_token) await request('POST', '/logout', { token: prev.access_token }); } catch {}
      clear();
    },
    async requestPasswordReset(email) {
      await request('POST', '/recover', { body: { email }, query: redirectTo ? { redirect_to: redirectTo } : undefined });
      return true;
    },
    async updatePassword(password) {
      const current = session || readStore();
      if (!current?.access_token) throw Object.assign(new Error('نشست بازیابی معتبر نیست.'), { code: 'auth_required', status: 401 });
      session = current;
      const user = await request('PUT', '/user', { token: session.access_token, body: { password: authPassword(password) } });
      session.user = user || session.user; writeStore(session);
      return true;
    },
    async resendVerification(email) {
      await request('POST', '/resend', { body: { type: 'signup', email } });
      return true;
    },
    consumeRedirect() {
      try {
        const h = new URLSearchParams(String(globalThis.location?.hash || '').replace(/^#/, ''));
        const q = new URLSearchParams(String(globalThis.location?.search || ''));
        const error = h.get('error_description') || q.get('error_description');
        if (error) return { error: 'پیوند ورود معتبر نیست یا منقضی شده است.', detail: error };
        const access = h.get('access_token'), refresh = h.get('refresh_token');
        if (access) {
          save({ access_token: access, refresh_token: refresh || '', expires_in: Number(h.get('expires_in')) || 3600, user: null });
          try { globalThis.history?.replaceState?.(null, '', globalThis.location.pathname + globalThis.location.search); } catch {}
          return { session: { ...session }, recovery: h.get('type') === 'recovery' };
        }
        return null;
      } catch { return null; }
    },
    apiHeaders() {
      const s = session || readStore();
      if (!s?.access_token) return null;
      return { apikey: key, Authorization: `Bearer ${s.access_token}` };
    },
    authHeaders() { return { apikey: key }; },
  };
  return api;
}

export const MVEAuth = createSupabaseAuth({
  ...readAuthConfig(),
  redirectTo: resolveAuthRedirect(),
});
if (typeof globalThis !== 'undefined') globalThis.MVEAuth = MVEAuth;
export default MVEAuth;
