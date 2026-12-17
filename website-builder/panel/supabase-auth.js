const STORE_KEY = 'mve_supabase_session_v1';
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

export function readAuthConfig(win = globalThis.window || globalThis) {
  const obj = win.MVE_SUPABASE && typeof win.MVE_SUPABASE === 'object' ? win.MVE_SUPABASE : {};
  const meta = n => { try { return win.document?.querySelector?.(`meta[name="${n}"]`)?.content || ''; } catch { return ''; } };
  return { url: String(win.MVE_SUPABASE_URL || obj.url || meta('mve-supabase-url') || '').replace(/\/+$/, ''), anonKey: String(win.MVE_SUPABASE_ANON_KEY || obj.anonKey || meta('mve-supabase-anon-key') || '').trim() };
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
      const map = { invalid_credentials: 'ایمیل یا گذرواژه درست نیست.', user_already_exists: 'این ایمیل قبلاً ثبت شده است.', email_not_confirmed: 'ایمیل خود را تأیید کنید.', over_request_rate_limit: 'کمی بعد دوباره تلاش کنید.' };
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
    async signUp({ email, password, display_name: displayName } = {}) {
      const data = await request('POST', '/signup', {
        body: { email, password, data: { display_name: displayName || '' } },
        query: redirectTo ? { redirect_to: redirectTo } : undefined,
      });
      if (data?.access_token) save(data);
      return { session: session ? { ...session } : null, user: data?.user || data || null, needsVerification: !data?.access_token };
    },
    async signIn({ email, password } = {}) {
      const data = await request('POST', '/token', { query: { grant_type: 'password' }, body: { email, password } });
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
      const user = await request('PUT', '/user', { token: session.access_token, body: { password } });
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
  redirectTo: globalThis.location?.origin && globalThis.location?.pathname ? `${globalThis.location.origin}${globalThis.location.pathname}` : '',
});
if (typeof globalThis !== 'undefined') globalThis.MVEAuth = MVEAuth;
export default MVEAuth;
