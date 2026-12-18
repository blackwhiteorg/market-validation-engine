// Public panel runtime configuration example (#824).
// Copy these values through deployment globals (MVE_SUPABASE_URL,
// MVE_SUPABASE_ANON_KEY, optional MVE_WEBSITE_BUILDER_API_BASE) or pass
// MVE_CONFIG before loading the panel modules. Never commit real keys.
// This file intentionally keeps the values empty so the panel shows its
// Persian configuration message and sends no request until it is configured.
globalThis.MVE_CONFIG = {
  supabaseUrl: '',
  supabaseAnonKey: '',
  websiteBuilderApiBase: '/functions/v1/website-builder-api',
};
