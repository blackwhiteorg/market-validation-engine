(function () {
  "use strict";
  var API = (window.MVE_API_BASE || "/api/v1").replace(/\/$/, "");
  var state = { mode: "signup", user: null, sites: [], busy: false };
  var $ =function(id){return document.getElementById(id);};
  var views = {};
  ["landing", "auth", "onboard", "sites", "loading", "boot"].forEach(function (v) { views[v] = $("v-" + v); });
  var MSG = {
    unauthenticated: "دوباره وارد شوید.",
    forbidden: "دسترسی ندارید.",
    conflict: "قبلاً ثبت شده است.",
    rate_limited: "کمی بعد دوباره تلاش کنید.",
    generic: "خطا رخ داد. دوباره تلاش کنید.",
    net: "ارتباط برقرار نشد."
  };
  var TYPE_FA = { corporate: "سایت شرکتی", catalog: "کاتالوگ محصولات", shop: "فروشگاه ساده" };
  var STATUS_FA = { draft: "پیش‌نویس", active: "فعال", archived: "بایگانی" };

  function show(name) {
    Object.keys(views).forEach(function (k) { views[k].classList.toggle("hide", k !== name); });
    $("logout").classList.toggle("hide", !state.user);
  }
  function csrf() {
    var m = document.cookie.match(/(?:^|;\s*)mve_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : "";
  }
  function msgEl(el,t){el.textContent=t||"";el.classList.toggle("hide",!t);}
  function setBusy(btn, on){btn.disabled=on;}
  function clearErrors(f){f.querySelectorAll(".err").forEach(function(e){e.textContent="";});}
  function fieldErrors(form, fields) {
    Object.keys(fields || {}).forEach(function (k) {
      var el = form.querySelector('.err[data-for="' + k + '"]');
      if (el) el.textContent = String(fields[k]);
    });
  }
  function request(method, path, body, extra) {
    var headers = {};
    var opts = { method: method, credentials: "same-origin", headers: headers };
    if (body !== undefined) { headers["Content-Type"] = "application/json; charset=utf-8"; opts.body = JSON.stringify(body); }
    var t = csrf();
    if (method !== "GET" && t) headers["X-CSRF-Token"] = t;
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
    var code = r && r.data && r.data.error && r.data.error.code;
    if (r && r.status === 401) return MSG.unauthenticated;
    if (r && (r.status === 404 || r.status === 403)) return MSG.forbidden;
    if (r && r.status === 409) return MSG.conflict;
    if (r && r.status === 429) return MSG.rate_limited;
    return MSG.generic;
  }
  function loadSites() {
    show("loading");
    return request("GET", "/sites").then(function (r) {
      if (r.status === 401) { state.user = null; show("auth"); setMode("login", MSG.unauthenticated); return; }
      if (!r.ok) return failSites(errText(r));
      state.sites = (r.data && Array.isArray(r.data.data)) ? r.data.data : [];
      renderSites();
      show("sites");
    }).catch(function () { failSites(MSG.net); });
  }
  function failSites(m) { msgEl($("s-msg"), m); $("s-retry").classList.remove("hide"); $("s-list").textContent = ""; show("sites"); }
  function renderSites() {
    msgEl($("s-msg"), "");
    $("s-retry").classList.add("hide");
    var list = $("s-list");
    list.textContent = "";
    if (!state.sites.length) {
      var p = document.createElement("p");
      p.className = "mu";
      p.textContent = "هنوز سایتی نساخته‌اید.";
      list.appendChild(p);
      return;
    }
    state.sites.forEach(function (s) {
      var d = document.createElement("div");
      d.className = "site";
      var h = document.createElement("strong");
      h.textContent = s.name || "";
      var t1 = document.createElement("span"); t1.className = "tag"; t1.textContent = TYPE_FA[s.site_type] || "";
      var t2 = document.createElement("span"); t2.className = "tag"; t2.textContent = STATUS_FA[s.status] || "";
      d.appendChild(h); d.appendChild(t1); d.appendChild(t2);
      list.appendChild(d);
    });
  }
  function setMode(mode, note) {
    state.mode = mode;
    var up = mode === "signup";
    $("tab-signup").className = "btn" + (up ? "" : " ghost");
    $("tab-login").className = "btn" + (up ? " ghost" : "");
    $("name-wrap").classList.toggle("hide", !up);
    $("a-name").required = false;
    $("a-pass").setAttribute("autocomplete", up ? "new-password" : "current-password");
    $("a-submit").textContent = up ? "ثبت‌نام" : "ورود";
    clearErrors($("f-auth"));
    msgEl($("auth-msg"), note || "");
  }
  function validateAuth() {
    var email = $("a-email").value.trim(), pass = $("a-pass").value;
    var errors = {};
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = "ایمیل نامعتبر است.";
    if (state.mode === "signup" && pass.length < 12) errors.password = "حداقل ۱۲ نویسه.";
    if (state.mode === "login" && !pass) errors.password = "رمز را وارد کنید.";
    fieldErrors($("f-auth"), errors);
    return !Object.keys(errors).length;
  }
  function onAuth(e) {
    e.preventDefault();
    if (state.busy || !validateAuth()) return;
    var btn = $("a-submit");
    state.busy = true; setBusy(btn, true);
    msgEl($("auth-msg"), "");
    var email = $("a-email").value.trim(), password = $("a-pass").value;
    function done() { state.busy = false; setBusy(btn, false); }
    if (state.mode === "signup") {
      var body = { email: email, password: password };
      var name = $("a-name").value.trim();
      if (name) body.display_name = name;
      request("POST", "/auth/signup", body).then(function (r) {
        if (r.ok) {
          $("a-pass").value = "";
          setMode("login", "حساب ساخته شد. وارد شوید.");
          return;
        }
        if (r.status === 422) fieldErrors($("f-auth"), r.data && r.data.error && r.data.error.fields);
        msgEl($("auth-msg"), errText(r));
      }).catch(function () { msgEl($("auth-msg"), MSG.net); }).then(done);
    } else {
      request("POST", "/auth/login", { email: email, password: password }).then(function (r) {
        if (!r.ok) {
          $("a-pass").value = "";
          msgEl($("auth-msg"), r.status === 401 ? "ورود ناموفق بود." : errText(r));
          return;
        }
        state.user = (r.data && r.data.user) || { email: email };
        $("a-pass").value = "";
        return loadSites();
      }).catch(function () { msgEl($("auth-msg"), MSG.net); }).then(done);
    }
  }
  function onLogout() {
    if (state.busy) return;
    state.busy = true;
    request("POST", "/auth/logout", {}).then(function () {
      state.user = null; state.sites = [];
      msgEl($("o-msg"), ""); msgEl($("s-msg"), "");
      $("f-onboard").reset();
      show("landing");
    }).catch(function () { msgEl($("s-msg"), MSG.net); show("sites"); }).then(function () { state.busy = false; });
  }
  function onOnboard(e) {
    e.preventDefault();
    if (state.busy) return;
    var form = $("f-onboard");
    clearErrors(form);
    msgEl($("o-msg"), "");
    var desc = $("o-desc").value.trim(), name = $("o-name").value.trim(), type = $("o-type").value;
    var errors = {};
    if (desc.length < 3) errors.description = "توضیح کوتاه است.";
    if (desc.length > 500) errors.description = "حداکثر ۵۰۰ نویسه.";
    if (!TYPE_FA[type]) errors.site_type = "نوع سایت لازم است.";
    if (name.length < 1) errors.name = "نام سایت لازم است.";
    if (name.length > 80) errors.name = "حداکثر ۸۰ نویسه.";
    fieldErrors(form, errors);
    if (Object.keys(errors).length) return;
    var btn = $("o-submit");
    state.busy = true; setBusy(btn, true);
    var key = crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random();
    request("POST", "/sites", { name: name, site_type: type }, { "Idempotency-Key": key }).then(function (r) {
      if (r.ok) {
        $("f-onboard").reset();
        return loadSites();
      }
      if (r.status === 401) { state.user = null; show("auth"); setMode("login", MSG.unauthenticated); return; }
      if (r.status === 422) fieldErrors(form, r.data && r.data.error && r.data.error.fields);
      msgEl($("o-msg"), errText(r));
    }).catch(function () { msgEl($("o-msg"), MSG.net); }).then(function () { state.busy = false; setBusy(btn, false); });
  }
  function boot() {
    show("loading");
    request("GET", "/auth/session").then(function (r) {
      if (!r.ok) { msgEl($("b-msg"), errText(r)); show("boot"); return; }
      if (r.data && r.data.authenticated) {
        state.user = r.data.user || {};
        return loadSites();
      }
      show("landing");
    }).catch(function () { msgEl($("b-msg"), MSG.net); show("boot"); });
  }
  $("go-signup").addEventListener("click", function () { setMode("signup"); show("auth"); });
  $("go-login").addEventListener("click", function () { setMode("login"); show("auth"); });
  $("tab-signup").addEventListener("click", function () { setMode("signup"); });
  $("tab-login").addEventListener("click", function () { setMode("login"); });
  $("a-back").addEventListener("click", function () { show("landing"); });
  $("f-auth").addEventListener("submit", onAuth);
  $("f-onboard").addEventListener("submit", onOnboard);
  $("o-cancel").addEventListener("click", function () { show("sites"); });
  $("go-onboard").addEventListener("click", function () { clearErrors($("f-onboard")); msgEl($("o-msg"), ""); show("onboard"); });
  $("s-retry").addEventListener("click", loadSites);
  $("b-retry").addEventListener("click", boot);
  $("logout").addEventListener("click", onLogout);
  boot();
})();

