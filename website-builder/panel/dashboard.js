// MVEAuth comes from ./supabase-auth.js loaded by dashboard.html.
(function () {
  "use strict";
  var MVEAuth = (typeof window !== "undefined" && window.MVEAuth) || globalThis.MVEAuth || null;
  function resolveApiBase() {
    var value = "";
    try {
      if (window.MVE_WEBSITE_BUILDER_API_BASE) value = String(window.MVE_WEBSITE_BUILDER_API_BASE);
      if (!value && typeof document !== "undefined" && document.querySelector) {
        var meta = document.querySelector('meta[name="website-builder-api-base"]');
        if (meta && meta.content) value = String(meta.content);
      }
      if (!value && window.MVE_API_BASE) value = String(window.MVE_API_BASE);
    } catch (e) { value = ""; }
    value = value.trim().replace(/\/+$/, "");
    return value || "/functions/v1/website-builder-api";
  }
  var CONFIG = (typeof window !== "undefined" && window.MVE_PANEL_CONFIG) || {};
  var configured = CONFIG.configured !== undefined ? CONFIG.configured === true : (!MVEAuth || typeof MVEAuth.isConfigured !== "function" ? true : !!MVEAuth.isConfigured());
  var API = CONFIG.apiBase || resolveApiBase();
  var PER_PAGE = 12;
  var state = { page: 1, pages: 1, loading: false, sites: [] };
  var pendingReload = false;
  var $ = function (id) { return document.getElementById(id); };
  var TYPE = { corporate: "سایت شرکتی", catalog: "کاتالوگ محصولات", shop: "فروشگاه ساده" };
  var STATUS = { draft: "پیش‌نویس", active: "فعال", archived: "بایگانی" };
  var DATE = new Intl.DateTimeFormat("fa-IR", { year: "numeric", month: "long", day: "numeric" });
  var MSG = {
    net: "ارتباط برقرار نشد. اتصال خود را بررسی کنید.",
    generic: "خطایی رخ داد. دوباره تلاش کنید.",
    auth: "برای دیدن سایت‌ها وارد حساب خود شوید.",
    forbidden: "این بخش برای شما باز نیست.",
    config: "پیکربندی سامانه کامل نیست. برای پیگیری با پشتیبانی تماس بگیرید."
  };

  function request(method, path, body, extra) {
    var headers = {};
    if (MVEAuth) Object.assign(headers, MVEAuth.apiHeaders() || MVEAuth.authHeaders());
    var opts = { method: method, credentials: "omit", headers: headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      opts.body = JSON.stringify(body);
    }
    if (extra) Object.keys(extra).forEach(function (k) { headers[k] = extra[k]; });
    return fetch(API + path, opts).then(function (res) {
      if (res.status === 204) return { ok: true, status: 204, data: null };
      return res.text().then(function (text) {
        var data = null;
        try { data = text ? JSON.parse(text) : null; } catch (e) { data = null; }
        return { ok: res.ok, status: res.status, data: data };
      });
    });
  }
  function errText(r) {
    if (r.status === 401) return MSG.auth;
    if (r.status === 403 || r.status === 404) return MSG.forbidden;
    if (r.status === 429) return "کمی بعد دوباره تلاش کنید.";
    if (r.status === 422) return "اطلاعات درست نیست.";
    if (r.status === 409) return "این اطلاعات هم‌زمان تغییر کرده است. دوباره تلاش کنید.";
    return MSG.generic;
  }
  function show(name) {
    ["loading", "empty", "list-wrap", "cd"].forEach(function (k) { $(k).classList.toggle("hide", k !== name); });
  }
  function errorView(text) {
    $("cd-msg").textContent = text;
    show("cd");
  }
  function fmtDate(v) {
    var d = new Date(v);
    return isNaN(d.getTime()) ? "" : DATE.format(d);
  }
  function safeData(data) {
    if (!data || !Array.isArray(data.data)) return null;
    var meta = data.page && typeof data.page === "object" ? data.page : {};
    return {
      sites: data.data.filter(function (s) { return s && typeof s.id === "string" && typeof s.name === "string"; }),
      page: Number(meta.page) > 0 ? Number(meta.page) : state.page,
      pages: Number(meta.total_pages) > 0 ? Number(meta.total_pages) : (meta.has_more === true ? state.page + 1 : 1)
    };
  }
  function deliveryFor(s) {
    var lib = window.MVEDelivery;
    if (!lib || typeof lib.buildDelivery !== "function") return null;
    try {
      var tasks = Array.isArray(s.tasks) ? s.tasks : [];
      var d = lib.buildDelivery({ site: s, tasks: tasks });
      if (!d || typeof d.phase !== "string" || typeof d.label !== "string") return null;
      var url = null;
      if (typeof d.url === "string") {
        try {
          var u = new URL(d.url);
          if (u.protocol === "https:" && u.origin === "https://blackwhiteorg.github.io" && u.pathname.indexOf("/market-validation-engine/") === 0 && u.pathname.indexOf("..") === -1) url = u.href;
        } catch (e) { url = null; }
      }
      return { phase: d.phase, label: d.label, url: url, message: typeof d.message === "string" ? d.message : "" };
    } catch (e2) { return null; }
  }
  function copyLink(url, statusEl, button) {
    function done(ok) {
      statusEl.textContent = ok ? "لینک عمومی کپی شد." : "کپی نشد؛ لینک را دستی بردارید.";
    }
    function fallback() {
      try {
        var area = document.createElement("textarea");
        area.value = url;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        var ok = document.execCommand("copy");
        document.body.removeChild(area);
        done(ok);
      } catch (e) { done(false); }
    }
    var nav = window.navigator || (typeof navigator !== "undefined" ? navigator : null);
    if (nav && nav.clipboard && typeof nav.clipboard.writeText === "function") {
      nav.clipboard.writeText(url).then(function () { done(true); }, fallback);
    } else fallback();
    if (button && typeof button.blur === "function") button.blur();
  }
  function deliveryNode(s) {
    var d = deliveryFor(s);
    if (!d) return null;
    var box = document.createElement("div");
    box.className = "delivery";
    box.setAttribute("data-phase", d.phase);
    var line = document.createElement("p");
    line.className = "meta";
    var badge = document.createElement("span");
    badge.className = "tag delivery-" + d.phase;
    badge.textContent = d.label;
    line.appendChild(badge);
    if (d.message) {
      var msg = document.createElement("span");
      msg.textContent = " " + d.message;
      line.appendChild(msg);
    }
    box.appendChild(line);
    if (!d.url) return box;
    var linkLine = document.createElement("p");
    linkLine.className = "delivery-url";
    var link = document.createElement("a");
    link.href = d.url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.dir = "ltr";
    link.textContent = d.url;
    linkLine.appendChild(link);
    box.appendChild(linkLine);
    var row = document.createElement("div");
    row.className = "actions";
    var open = document.createElement("a");
    open.className = "btn";
    open.href = d.url;
    open.target = "_blank";
    open.rel = "noopener noreferrer";
    open.textContent = "باز کردن سایت";
    var copy = document.createElement("button");
    copy.className = "btn ghost";
    copy.type = "button";
    copy.textContent = "کپی لینک";
    copy.setAttribute("aria-label", "کپی لینک عمومی " + s.name);
    var copyMsg = document.createElement("p");
    copyMsg.className = "meta";
    copyMsg.setAttribute("role", "status");
    copyMsg.setAttribute("aria-live", "polite");
    copy.addEventListener("click", function () { copyLink(d.url, copyMsg, copy); });
    row.appendChild(open);
    row.appendChild(copy);
    box.appendChild(row);
    box.appendChild(copyMsg);
    return box;
  }
  function renderCard(s) {
    var card = document.createElement("article");
    card.className = "card site";
    card.setAttribute("data-site-id", s.id);
    var top = document.createElement("div");
    top.className = "top";
    var h = document.createElement("h2");
    h.textContent = s.name;
    var badge = document.createElement("span");
    var st = STATUS[s.status] ? s.status : "draft";
    badge.className = "tag " + st;
    badge.textContent = STATUS[st];
    top.appendChild(h);
    top.appendChild(badge);
    card.appendChild(top);
    var meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = (TYPE[s.site_type] || "سایت") + (s.updated_at ? " · آخرین به‌روزرسانی: " + fmtDate(s.updated_at) : "");
    card.appendChild(meta);
    var dn = deliveryNode(s);
    if (dn) card.appendChild(dn);
    var actions = document.createElement("div");
    actions.className = "actions";
    var open = document.createElement("a");
    open.className = "btn";
    open.href = "./site-workspace.html?id=" + encodeURIComponent(s.id);
    open.textContent = "مدیریت سایت";
    actions.appendChild(open);
    var leads = document.createElement("a");
    leads.className = "btn ghost";
    leads.href = "./leads.html?id=" + encodeURIComponent(s.id);
    leads.textContent = "سرنخ‌ها";
    actions.appendChild(leads);
    card.appendChild(actions);
    return card;
  }
  function renderList() {
    var list = $("list");
    list.textContent = "";
    state.sites.forEach(function (s) { list.appendChild(renderCard(s)); });
    $("pageinfo").textContent = "صفحه " + state.page + " از " + state.pages;
    $("prev").disabled = state.loading || state.page <= 1;
    $("next").disabled = state.loading || state.page >= state.pages;
  }
  function load(page) {
    if (!configured) { errorView(MSG.config); return; }
    if (state.loading) { pendingReload = true; return; }
    state.loading = true;
    $("prev").disabled = true;
    $("next").disabled = true;
    show("loading");
    request("GET", "/sites?page=" + page + "&per_page=" + PER_PAGE).then(function (r) {
      if (r.status === 401) { errorView(MSG.auth); return; }
      if (!r.ok) { errorView(errText(r)); return; }
      var parsed = safeData(r.data);
      if (!parsed) { errorView(MSG.generic); return; }
      state.page = parsed.page;
      state.pages = parsed.pages;
      state.sites = parsed.sites;
      if (!state.sites.length && state.page === 1) { show("empty"); return; }
      $("logout").classList.toggle("hide", false);
      renderList();
      show("list-wrap");
    }).catch(function () { errorView(MSG.net); }).then(function () {
      state.loading = false;
      if (!$("list-wrap").classList.contains("hide")) renderList();
      if (pendingReload) { pendingReload = false; load(1); }
    });
  }
  // Reload the list from GET /sites after the wizard saved the template.
  // The server response is the only source of the shown rows.
  window.addEventListener("mve:site-created", function () {
    pendingReload = false;
    load(1);
  });
  window.addEventListener("mve:delivery-ready", function () {
    if (state.sites.length) renderList();
  });
  function shift(delta) {
    var next = state.page + delta;
    if (next >= 1 && next <= state.pages) load(next);
  }
  $("prev").addEventListener("click", function () { shift(-1); });
  $("next").addEventListener("click", function () { shift(1); });
  $("cd-retry").addEventListener("click", function () { load(state.page); });
  $("logout").addEventListener("click", function () {
    if (!configured || state.loading) return;
    state.loading = true;
    (MVEAuth ? MVEAuth.signOut() : Promise.resolve()).then(function () {
      window.location.href = "./index.html";
    }).catch(function () { errorView(MSG.net); }).then(function () { state.loading = false; });
  });
  load(1);
})();
