// Single public runtime configuration source for all panel pages (#824).
//
// Public configuration contract (no secrets, no real keys in the repository):
// - MVE_SUPABASE_URL: public Supabase project URL (also MVE_CONFIG.supabaseUrl or
//   meta[name="mve-supabase-url"]).
// - MVE_SUPABASE_ANON_KEY: publishable anon key only (also MVE_CONFIG.supabaseAnonKey
//   or meta[name="mve-supabase-anon-key"]). Never use service-role keys in the panel.
// - MVE_WEBSITE_BUILDER_API_BASE: live API base, default
//   /functions/v1/website-builder-api (also MVE_API_BASE, MVE_CONFIG.websiteBuilderApiBase
//   or meta[name="website-builder-api-base"]).
// Precedence: explicit globals > window.MVE_CONFIG > meta tags > live API default.
// Missing Supabase URL or anon key sets configured=false, installs the Persian
// PANEL_CONFIG_ERROR_MESSAGE and makes panel APIs stop before any network request
// with code=config_missing. Deployers can pass values via globals or meta tags;
// PANEL_PUBLIC_CONFIG_EXAMPLE documents the empty public shape for deployment.
export const LIVE_WEBSITE_BUILDER_API_BASE = '/functions/v1/website-builder-api';
// Signup confirmation and password-reset links always return to the published panel (#871).
// The browser origin is never used: a local or preview origin would send the email
// link to localhost, and Supabase Auth falls back to site_url when redirect_to is
// not an allowed URL.
export const PUBLIC_PANEL_REDIRECT_URL = 'https://blackwhiteorg.github.io/market-validation-engine/website-builder/panel/index.html';
export const PANEL_CONFIG_ERROR_MESSAGE = 'پیکربندی سامانه کامل نیست. برای پیگیری با پشتیبانی تماس بگیرید.';

export function panelConfigError() {
  return Object.assign(new Error(PANEL_CONFIG_ERROR_MESSAGE), { code: 'config_missing', retryable: false });
}

export function readPanelConfig(win = globalThis.window || globalThis) {
  const w = win || globalThis;
  const meta = (name) => { try { return w.document?.querySelector?.(`meta[name="${name}"]`)?.content || ''; } catch { return ''; } };
  const obj = w.MVE_CONFIG && typeof w.MVE_CONFIG === 'object' ? w.MVE_CONFIG : {};
  const sup = w.MVE_SUPABASE && typeof w.MVE_SUPABASE === 'object' ? w.MVE_SUPABASE : {};
  const supabaseUrl = String(w.MVE_SUPABASE_URL || obj.supabaseUrl || sup.url || meta('mve-supabase-url') || '').trim().replace(/\/+$/, '');
  const supabaseAnonKey = String(w.MVE_SUPABASE_ANON_KEY || obj.supabaseAnonKey || sup.anonKey || meta('mve-supabase-anon-key') || '').trim();
  const rawBase = String(w.MVE_WEBSITE_BUILDER_API_BASE || obj.websiteBuilderApiBase || meta('website-builder-api-base') || w.MVE_API_BASE || '').trim();
  const apiBase = (rawBase || LIVE_WEBSITE_BUILDER_API_BASE).replace(/\/+$/, '');
  const rawRedirect = String(w.MVE_AUTH_REDIRECT_URL || obj.authRedirectUrl || meta('mve-auth-redirect-url') || '').trim();
  const authRedirectUrl = rawRedirect || PUBLIC_PANEL_REDIRECT_URL;
  return Object.freeze({ supabaseUrl, supabaseAnonKey, apiBase, authRedirectUrl, configured: Boolean(supabaseUrl && supabaseAnonKey) });
}

export function installPanelConfig(win = globalThis.window || globalThis) {
  const cfg = readPanelConfig(win);
  const target = win && typeof win === 'object' ? win : globalThis;
  try { target.MVE_PANEL_CONFIG = cfg; if (target === globalThis) globalThis.MVE_PANEL_CONFIG = cfg; } catch {}
  try {
    if (cfg.supabaseUrl) target.MVE_SUPABASE_URL = globalThis.MVE_SUPABASE_URL = cfg.supabaseUrl;
    if (cfg.supabaseAnonKey) target.MVE_SUPABASE_ANON_KEY = globalThis.MVE_SUPABASE_ANON_KEY = cfg.supabaseAnonKey;
    if (cfg.apiBase) target.MVE_WEBSITE_BUILDER_API_BASE = globalThis.MVE_WEBSITE_BUILDER_API_BASE = cfg.apiBase;
  } catch {}
  try {
    const meta = target.document?.querySelector?.('meta[name="website-builder-api-base"]');
    if (meta) meta.content = cfg.apiBase;
  } catch {}
  return cfg;
}

export function isPanelConfigured(win = globalThis) {
  const w = win || globalThis;
  const cfg = w.MVE_PANEL_CONFIG || globalThis.MVE_PANEL_CONFIG;
  if (cfg && typeof cfg.configured === 'boolean') return cfg.configured;
  const auth = w.MVEAuth || globalThis.MVEAuth;
  if (auth && typeof auth.isConfigured === 'function') return !!auth.isConfigured();
  return false;
}

// Guard panel runtime calls. Explicit auth/transport options keep legacy unit harnesses working;
// page runtime without a transport is blocked before any request when public config is missing.
export function assertPanelConfigured({ auth = null, fetchImpl = null, win = globalThis } = {}) {
  if (auth && typeof auth.isConfigured === 'function' && !auth.isConfigured()) throw panelConfigError();
  if (fetchImpl && typeof fetchImpl === 'function') return;
  if (auth) return;
  if (!isPanelConfigured(win)) throw panelConfigError();
}

// Empty public example values for deployments (never put real secrets in the repository).
export const PANEL_PUBLIC_CONFIG_EXAMPLE = Object.freeze({
  supabaseUrl: '',
  supabaseAnonKey: '',
  websiteBuilderApiBase: LIVE_WEBSITE_BUILDER_API_BASE,
});

export const PANEL_CONFIG = installPanelConfig();
export default PANEL_CONFIG;
