export const LIVE_API_BASE = '/functions/v1/website-builder-api';

export function resolveApiBase(win = (typeof window !== 'undefined' ? window : globalThis)) {
  const w = win || {};
  let value = '';
  try {
    if (w.MVE_WEBSITE_BUILDER_API_BASE) value = String(w.MVE_WEBSITE_BUILDER_API_BASE);
    if (!value && w.document && typeof w.document.querySelector === 'function') {
      const meta = w.document.querySelector('meta[name="website-builder-api-base"]');
      if (meta && meta.content) value = String(meta.content);
    }
    if (!value && w.MVE_API_BASE) value = String(w.MVE_API_BASE);
  } catch { value = ''; }
  value = value.trim().replace(/\/+$/, '');
  return value || LIVE_API_BASE;
}
