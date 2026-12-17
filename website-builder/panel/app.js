(function () {
"use strict";
var API = (window.MVE_API_BASE || "/api/v1").replace(/\/$/, "");
var $ = function (id) { return document.getElementById(id); };
var VIEWS = ["v-boot", "v-landing", "v-auth", "v-onboard", "v-sites"];
var TYPE = { corporate: "سایت شرکتی", catalog: "کاتالوگ محصولات", shop: "فروشگاه ساده" };
var STATUS = { draft: "پیش‌نویس", active: "فعال", archived: "بایگانی" };
var MSG = {
net: "ارتباط برقرار نشد.",
generic: "خطا رخ داد. دوباره تلاش کنید.",
auth: "دوباره وارد شوید.",
rate: "کمی بعد دوباره تلاش کنید.",
validation: "اطلاعات درست نیست.",
denied: "این بخش برای شما باز نیست."
};
var state = { mode: "signup", busy: false, authenticated: false, sites: [] };
function show(name) {
VIEWS.forEach(function (id) {
var el = $(id);
if (el) el.classList.toggle("hide", id !== name);
});
}
function setMsg(id, text) { $(id).textContent = text || ""; }
function csrf() {
var m = (document.cookie || "").match(/(?:^|;\s*)mve_csrf=([^;]+)/);
return m ? decodeURIComponent(m[1]) : "";
}
function request(method, path, body, extra) {
var headers = {};
var opts = { method: method, credentials: "same-origin", headers: headers };
if (body !== undefined) {
headers["Content-Type"] = "application/json; charset=utf-8";
opts.body = JSON.stringify(body);
}
if (method !== "GET") {
var t = csrf();
if (t) headers["X-CSRF-Token"] = t;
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
function clearErrors(form) {
var list = form.querySelectorAll(".err");
for (var i = 0; i < list.length; i++) {
list[i].textContent = "";
list[i].setAttribute("aria-hidden", "true");
}
}
function setFieldError(form, field, text) {
var el = form.querySelector('[data-for="' + field + '"]');
if (!el) return;
el.textContent = text || "";
el.setAttribute("aria-hidden", text ? "false" : "true");
}
function setMode(mode) {
state.mode = mode;
var signup = mode === "signup";
$("name-wrap").classList.toggle("hide", !signup);
$("a-submit").textContent = signup ? "ساخت حساب" : "ورود";
$("tab-signup").classList.toggle("on", signup);
$("tab-login").classList.toggle("on", !signup);
}
function openAuth(mode) {
setMode(mode);
clearErrors($("f-auth"));
setMsg("auth-msg", "");
$("a-pass").value = "";
show("v-auth");
}
function openOnboard() {
clearErrors($("f-onboard"));
setMsg("o-msg", "");
show("v-onboard");
}
function appendText(parent, tag, cls, text) {
var el = document.createElement(tag);
if (cls) el.className = cls;
el.textContent = text;
parent.appendChild(el);
return el;
}
function renderSites() {
var list = $("s-list");
list.textContent = "";
if (!state.sites.length) {
appendText(list, "p", "mu", "هنوز سایتی نساخته‌اید. با توضیح کسب‌وکارتان اولین سایت را بسازید.");
return;
}
state.sites.forEach(function (s) {
var card = document.createElement("article");
card.className = "card site";
appendText(card, "h2", "", s.name);
var meta = (TYPE[s.site_type] || "سایت") + " · " + (STATUS[s.status] || STATUS.draft);
appendText(card, "p", "meta", meta);
list.appendChild(card);
});
}
function sitesFailed(text) {
$("v-loading").classList.add("hide");
setMsg("s-msg", text);
$("s-retry").classList.remove("hide");
}
function loadSites() {
if (state.busy) return;
state.busy = true;
show("v-sites");
$("v-loading").classList.remove("hide");
$("s-retry").classList.add("hide");
setMsg("s-msg", "");
request("GET", "/sites").then(function (r) {
if (r.status === 401) {
state.authenticated = false;
$("logout").classList.add("hide");
setMode("login");
setMsg("auth-msg", MSG.auth);
show("v-auth");
return;
}
if (!r.ok) {
sitesFailed(r.status === 429 ? MSG.rate : (r.status === 403 || r.status === 404 ? MSG.denied : MSG.generic));
return;
}
var data = r.data && Array.isArray(r.data.data) ? r.data.data : null;
if (!data) { sitesFailed(MSG.generic); return; }
state.sites = data.filter(function (s) {
return s && typeof s.id === "string" && typeof s.name === "string";
});
$("v-loading").classList.add("hide");
$("logout").classList.remove("hide");
renderSites();
}).catch(function () {
sitesFailed(MSG.net);
}).then(function () { state.busy = false; });
}
function handleFieldErrors(form, r) {
var fields = r.data && r.data.error && r.data.error.fields;
if (fields && typeof fields === "object") {
Object.keys(fields).forEach(function (k) { setFieldError(form, k, String(fields[k])); });
}
}
function submitAuth(ev) {
if (ev && ev.preventDefault) ev.preventDefault();
var form = $("f-auth");
clearErrors(form);
setMsg("auth-msg", "");
var signup = state.mode === "signup";
var email = $("a-email").value.trim();
var password = $("a-pass").value;
var name = $("a-name").value.trim();
var body = signup ? { email: email, password: password, display_name: name } : { email: email, password: password };
var btn = $("a-submit");
btn.disabled = true;
request("POST", signup ? "/auth/signup" : "/auth/login", body).then(function (r) {
$("a-pass").value = "";
if (r.ok && signup) {
setMode("login");
setMsg("auth-msg", "حساب ساخته شد. اکنون وارد شوید.");
return;
}
if (r.ok) {
state.authenticated = true;
$("logout").classList.remove("hide");
show("v-sites");
loadSites();
return;
}
if (r.status === 422) { handleFieldErrors(form, r); setMsg("auth-msg", MSG.generic); return; }
if (r.status === 429) { setMsg("auth-msg", MSG.rate); return; }
if (r.status === 401) { setMsg("auth-msg", "ایمیل یا گذرواژه درست نیست."); return; }
setMsg("auth-msg", r.status === 400 ? MSG.validation : MSG.generic);
}).catch(function () {
$("a-pass").value = "";
setMsg("auth-msg", MSG.net);
}).then(function () { btn.disabled = false; });
}
function submitOnboard(ev) {
if (ev && ev.preventDefault) ev.preventDefault();
var form = $("f-onboard");
clearErrors(form);
setMsg("o-msg", "");
var desc = $("o-desc").value.trim();
var name = $("o-name").value.trim();
var type = $("o-type").value;
var bad = false;
if (!desc) { setFieldError(form, "description", "توضیح کسب‌وکار را بنویسید."); bad = true; }
if (!name) { setFieldError(form, "name", "نام سایت را وارد کنید."); bad = true; }
if (!TYPE[type]) { setFieldError(form, "site_type", "نوع سایت را انتخاب کنید."); bad = true; }
if (bad) { setMsg("o-msg", MSG.generic); return; }
var key = crypto.randomUUID();
var btn = $("o-submit");
btn.disabled = true;
request("POST", "/sites", { name: name, site_type: type }, { "Idempotency-Key": key }).then(function (r) {
if (r.ok) {
$("logout").classList.remove("hide");
show("v-sites");
loadSites();
return;
}
if (r.status === 401) {
state.authenticated = false;
$("logout").classList.add("hide");
setMode("login");
setMsg("auth-msg", MSG.auth);
show("v-auth");
return;
}
if (r.status === 422) { handleFieldErrors(form, r); setMsg("o-msg", MSG.validation); return; }
if (r.status === 429) { setMsg("o-msg", MSG.rate); return; }
setMsg("o-msg", r.status === 403 || r.status === 404 ? MSG.denied : MSG.generic);
}).catch(function () {
setMsg("o-msg", MSG.net);
}).then(function () { btn.disabled = false; });
}
function logout() {
if (state.busy) return;
state.busy = true;
var btn = $("logout");
btn.disabled = true;
request("POST", "/auth/logout", {}).then(function (r) {
if (!r.ok) {
setMsg("s-msg", r.status === 429 ? MSG.rate : MSG.generic);
$("s-retry").classList.remove("hide");
return;
}
state.authenticated = false;
state.sites = [];
$("logout").classList.add("hide");
setMode("login");
setMsg("auth-msg", "");
show("v-landing");
}).catch(function () {
setMsg("s-msg", MSG.net);
$("s-retry").classList.remove("hide");
}).then(function () { state.busy = false; btn.disabled = false; });
}
function on(id, evt, fn) {
var el = $(id);
if (el && el.addEventListener) el.addEventListener(evt, fn);
}
function boot() {
$("logout").classList.add("hide");
$("s-retry").classList.add("hide");
$("b-retry").classList.add("hide");
setMode("signup");
show("v-boot");
request("GET", "/auth/session").then(function (r) {
if (r.ok && r.data && r.data.authenticated) {
state.authenticated = true;
loadSites();
return;
}
state.authenticated = false;
show("v-landing");
}).catch(function () {
state.authenticated = false;
show("v-landing");
});
}
on("go-signup", "click", function () { openAuth("signup"); });
on("go-login", "click", function () { openAuth("login"); });
on("tab-signup", "click", function () { openAuth("signup"); });
on("tab-login", "click", function () { openAuth("login"); });
on("a-back", "click", function () { setMsg("auth-msg", ""); show("v-landing"); });
on("f-auth", "submit", submitAuth);
on("go-onboard", "click", openOnboard);
on("o-cancel", "click", function () { show(state.authenticated ? "v-sites" : "v-landing"); });
on("f-onboard", "submit", submitOnboard);
on("s-retry", "click", function () { if (state.authenticated) loadSites(); });
on("b-retry", "click", function () { if (state.authenticated) loadSites(); });
on("logout", "click", logout);
boot();
})();
