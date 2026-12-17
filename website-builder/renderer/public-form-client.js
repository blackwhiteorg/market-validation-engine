(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.WebsiteBuilderPublicForms = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  var SLUG = /^[a-z0-9][a-z0-9-]{1,62}$/, EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var KINDS = { order: 'orders', lead: 'leads' };
  var MSG = {
    not_configured: 'ارسال فرم فعال نیست.',
    validation_error: 'اطلاعات فرم معتبر نیست.',
    inactive: 'سرویس فعال نیست.',
    rate_limited: 'درخواست‌ها زیاد است.',
    invalid_response: 'پاسخ سرویس معتبر نبود.',
    network_error: 'ارتباط برقرار نشد.',
    created: 'ثبت شد؛ به‌زودی تماس می‌گیریم.'
  };
  function t(v) { return (typeof v === 'string' || typeof v === 'number') ? String(v).trim() : ''; }
  function O(v) { return v && typeof v === 'object' ? v : {}; }
  function keyOk(key) {
    if (!key || /[\s\u0000-\u001f\u007f]/.test(key)) return false;
    if (/^sb_publishable_[A-Za-z0-9_-]{8,}$/.test(key)) return true;
    if (key.split('.').length !== 3) return false;
    try {
      var b = key.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (b.length % 4) b += '=';
      return JSON.parse(atob(b)).role === 'anon';
    } catch (e) { return false; }
  }
  function normalizeConfig(inp) {
    var c = O(inp), u;
    var base = t(c.apiBase), key = t(c.publishableKey);
    var slug = t(c.siteSlug).toLowerCase();
    try { u = new URL(base); } catch (e) { return { ok: false }; }
    var path = u.pathname.replace(/\/+$/, '');
    if (!SLUG.test(slug) || !keyOk(key)) return { ok: false };
    if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash || path !== '/functions/v1/website-builder-api') return { ok: false };
    return { ok: true, config: { apiBase: u.origin + path, publishableKey: key, siteSlug: slug, fetchImpl: c.fetchImpl || null } };
  }
  function cl(v, max, k, f) { var s = t(v); if (s.length > max) { f[k] = 'too_long'; return ''; } return s; }
  function buildOrder(inp) {
    var i = O(inp), f = {};
    var name = cl(i.customer_name, 160, 'customer_name', f), phone = cl(i.customer_phone, 40, 'customer_phone', f);
    var email = cl(i.customer_email, 254, 'customer_email', f).toLowerCase(), note = cl(i.customer_note, 1000, 'customer_note', f);
    var cur = (cl(i.currency, 3, 'currency', f) || 'IRR').toUpperCase();
    if (!name && !f.customer_name) f.customer_name = 'required';
    if (phone.length < 3 && !f.customer_phone) f.customer_phone = 'invalid';
    if (email && !EMAIL.test(email) && !f.customer_email) f.customer_email = 'invalid';
    if (!/^[A-Z]{3}$/.test(cur) && !f.currency) f.currency = 'invalid';
    var raw = i.items, items = [];
    if (typeof raw === 'string') { try { raw = JSON.parse(raw); } catch (e) { raw = []; } }
    if (!Array.isArray(raw)) raw = [];
    if (raw.length < 1 || raw.length > 50) f.items = 'invalid';
    for (var n = 0; n < raw.length; n++) {
      var it = raw[n], nm = '', pr = NaN, qt = NaN;
      if (it && typeof it === 'object' && !Array.isArray(it)) { nm = cl(it.item_name, 200, 'items', f); pr = Number(it.unit_price); qt = Number(it.quantity); }
      if (!nm || !Number.isSafeInteger(pr) || !Number.isSafeInteger(qt) || pr < 0 || qt < 1 || qt > 999) { f.items = 'invalid'; break; }
      items.push({ item_name: nm, unit_price: pr, quantity: qt });
    }
    if (Object.keys(f).length) return { ok: false, code: 'validation_error', fields: f };
    return { ok: true, payload: { customer_name: name, customer_phone: phone, customer_email: email || null, customer_note: note || null, currency: cur, items: items } };
  }
  function buildLead(inp) {
    var i = O(inp), f = {};
    var name = cl(i.name, 160, 'name', f), phone = cl(i.phone, 40, 'phone', f), email = cl(i.email, 254, 'email', f).toLowerCase();
    var message = cl(i.message, 4000, 'message', f), source = cl(i.source, 80, 'source', f) || 'site_form';
    if (!message && !f.message) f.message = 'required';
    if (phone && phone.length < 3 && !f.phone) f.phone = 'invalid';
    if (email && !EMAIL.test(email) && !f.email) f.email = 'invalid';
    if (!phone && !email && !f.phone && !f.email) f.contact = 'phone_or_email_required';
    if (Object.keys(f).length) return { ok: false, code: 'validation_error', fields: f };
    return { ok: true, payload: { name: name || null, phone: phone || null, email: email || null, message: message, source: source } };
  }
  function fail(code, status, fields) {
    return { ok: false, code: code, status: status || 0, message: MSG[code] || MSG.invalid_response, fields: fields || {} };
  }
  function post(kind, c, payload, fetchImpl) {
    var url = c.apiBase + '/public/sites/' + c.siteSlug + '/' + KINDS[kind];
    var f = fetchImpl || c.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!f) return Promise.resolve(fail('network_error', 0));
    var init = { method: 'POST', headers: { apikey: c.publishableKey, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) };
    return Promise.resolve().then(function () { return f(url, init); }).then(function (res) {
      if (!res || typeof res.status !== 'number') return fail('invalid_response', 0);
      return Promise.resolve().then(function () { return typeof res.text === 'function' ? res.text() : ''; }).then(function (raw) {
        var data = null;
        try { data = raw ? JSON.parse(raw) : null; } catch (e) {}
        if (res.status === 201 && data && data.ok === true) {
          var ent = kind === 'order' ? data.order : data.lead;
          if (ent && ent.id !== undefined && ent.id !== null) return { ok: true, status: 201, [kind]: ent };
        }
        var fields = data && data.fields && typeof data.fields === 'object' && !Array.isArray(data.fields) ? data.fields : {};
        if (res.status === 422) return fail('validation_error', 422, fields);
        if (res.status === 404 || res.status === 405 || res.status === 503) return fail('inactive', res.status);
        if (res.status === 429) return fail('rate_limited', 429);
        if (res.status >= 500) return fail('server_error', res.status);
        return fail(res.status >= 200 && res.status < 300 ? 'invalid_response' : 'request_failed', res.status);
      });
    }).catch(function () { return fail('network_error', 0); });
  }
  function submitOrder(config, input, options) {
    var c = normalizeConfig(config);
    if (!c.ok) return Promise.resolve(fail('not_configured', 0));
    var b = buildOrder(input);
    if (!b.ok) return Promise.resolve(fail('validation_error', 0, b.fields));
    return post('order', c.config, b.payload, options && options.fetchImpl);
  }
  function submitLead(config, input, options) {
    var c = normalizeConfig(config);
    if (!c.ok) return Promise.resolve(fail('not_configured', 0));
    var b = buildLead(input);
    if (!b.ok) return Promise.resolve(fail('validation_error', 0, b.fields));
    return post('lead', c.config, b.payload, options && options.fetchImpl);
  }
  function bindPublicForms(root, config) {
    var doc = root || (typeof document !== 'undefined' ? document : null);
    if (!doc || typeof doc.querySelectorAll !== 'function') return [];
    var c = normalizeConfig(config), forms = doc.querySelectorAll('form[data-wb-form]');
    for (var i = 0; i < forms.length; i++) (function (form) {
      var kind = t(form.getAttribute('data-wb-form')).toLowerCase().replace(/s$/, '');
      if (!KINDS[kind]) return;
      var btn = form.querySelector('[type="submit"], button'), st = form.querySelector('[data-wb-status]');
      if (!c.ok) {
        if (btn) btn.disabled = true;
        form.setAttribute('data-wb-state', 'disabled');
        if (st) { st.setAttribute('role', 'status'); st.textContent = MSG.not_configured; }
        return;
      }
      form.setAttribute('data-wb-state', 'ready');
      form.addEventListener('submit', function (ev) {
        ev.preventDefault();
        if (form.getAttribute('data-wb-state') === 'sending') return;
        form.setAttribute('data-wb-state', 'sending');
        if (btn) btn.disabled = true;
        var data = {};
        try { new FormData(form).forEach(function (v, k) { data[k] = String(v); }); } catch (e) {}
        var run = kind === 'order' ? submitOrder(c.config, data) : submitLead(c.config, data);
        run.then(function (r) {
          var ok = !!r && r.ok === true;
          form.setAttribute('data-wb-state', ok ? 'success' : 'error');
          if (st) { st.setAttribute('role', ok ? 'status' : 'alert'); st.textContent = ok ? MSG.created : (r && r.message) || MSG.invalid_response; }
          if (btn) btn.disabled = ok;
        });
      });
    })(forms[i]);
    return forms;
  }
  function init(doc) {
    var s = doc && doc.querySelector ? doc.querySelector('script[data-wb-public-forms]') : null;
    if (!s || !s.dataset) return [];
    return bindPublicForms(doc, { apiBase: s.dataset.wbApiBase, publishableKey: s.dataset.wbPublishableKey, siteSlug: s.dataset.wbSiteSlug, siteType: s.dataset.wbSiteType });
  }
  return { normalizeConfig: normalizeConfig, buildOrder: buildOrder, buildLead: buildLead, submitOrder: submitOrder, submitLead: submitLead, bindPublicForms: bindPublicForms, init: init };
});
if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
  var boot = function () { if (typeof window !== 'undefined' && window.WebsiteBuilderPublicForms) window.WebsiteBuilderPublicForms.init(document); };
  document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', boot) : boot();
}
