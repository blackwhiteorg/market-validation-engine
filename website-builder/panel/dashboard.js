(function () {
  "use strict";
  var API = (window.MVE_API_BASE || "/api/v1").replace(/\/$/, "");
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
    forbidden: "این بخش برای شما باز نیست."
  };

  function request(method, path, body, extra) {
    var headers = {};
    var opts = { method: method, credentials: "same-origin", headers: headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      opts.body = JSON.stringify(body);
    }
    if (method !== "GET") {
      var m = document.cookie.match(/(?:^|;\s*)mve_csrf=([^;]+)/);
      if (m) headers["X-CSRF-Token"] = decodeURIComponent(m[1]);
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
      pages: Number(meta.total_pages) > 0 ? Number(meta.total_pages) : 1
    };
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
    var actions = document.createElement("div");
    actions.className = "actions";
    var open = document.createElement("a");
    open.className = "btn";
    open.href = "./site-workspace.html?id=" + encodeURIComponent(s.id);
    open.textContent = "مدیریت سایت";
    actions.appendChild(open);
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
  function shift(delta) {
    var next = state.page + delta;
    if (next >= 1 && next <= state.pages) load(next);
  }
  $("prev").addEventListener("click", function () { shift(-1); });
  $("next").addEventListener("click", function () { shift(1); });
  $("cd-retry").addEventListener("click", function () { load(state.page); });
  $("logout").addEventListener("click", function () {
    if (state.loading) return;
    state.loading = true;
    request("POST", "/auth/logout", {}).then(function (r) {
      if (r.ok) { window.location.href = "./index.html"; return; }
      errorView(errText(r));
    }).catch(function () { errorView(MSG.net); }).then(function () { state.loading = false; });
  });
  load(1);
})();
