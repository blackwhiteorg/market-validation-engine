import { MVEAuth } from './supabase-auth.js';
import { resolveApiBase } from './live-api-base.js';
const API = resolveApiBase(typeof window !== "undefined" ? window : globalThis);
var $ = function (id) { return document.getElementById(id); };
var VIEWS = ["v-boot", "v-landing", "v-auth", "v-onboard", "v-sites", "v-recover", "v-reset"];
var TYPE = { corporate: "سایت شرکتی", catalog: "کاتالوگ محصولات", shop: "فروشگاه ساده" };
var STATUS = { draft: "پیش‌نویس", active: "فعال", archived: "بایگانی" };
var MSG = {
net: "ارتباط برقرار نشد.",
generic: "خطا رخ داد. دوباره تلاش کنید.",
auth: "دوباره وارد شوید.",
identifier: "ایمیل یا شماره موبایل را درست وارد کنید.",
password: "گذرواژه را وارد کنید.",
rate: "کمی بعد دوباره تلاش کنید.",
validation: "اطلاعات درست نیست.",
denied: "این بخش برای شما باز نیست.",
config: "پیکربندی سامانه کامل نیست. برای پیگیری با پشتیبانی تماس بگیرید.",
conflict: "این درخواست قبلاً ثبت شده است."
};
var state = { mode: "signup", busy: false, authenticated: false, sites: [], settings: null, pendingEmail: "" };
function show(name) {
VIEWS.forEach(function (id) {
var el = $(id);
if (el) el.classList.toggle("hide", id !== name);
});
}
function setMsg(id, text) { var el = $(id); if (el) el.textContent = text || ""; }
function toggleEl(id, hidden) { var el = $(id); if (el) el.classList.toggle("hide", !!hidden); }
function applySettings(settings) {
state.settings = settings || null;
var phone = !!(settings && settings.phone === true);
var email = !settings || settings.email !== false;
var label = $("a-email-label");
var input = $("a-email");
var hint = $("auth-hint");
if (!phone && email) {
if (label) label.textContent = "ایمیل";
if (input) { input.type = "email"; input.placeholder = "نشانی ایمیل"; }
if (hint) { hint.textContent = "ثبت‌نام با شماره موبایل در حال حاضر فعال نیست. لطفاً با ایمیل ثبت‌نام کنید."; hint.classList.remove("hide"); }
} else if (phone && !email) {
if (label) label.textContent = "شماره موبایل";
if (input) { input.type = "tel"; input.placeholder = "شماره موبایل"; }
if (hint) { hint.textContent = "ثبت‌نام با ایمیل در حال حاضر فعال نیست. لطفاً با شماره موبایل ثبت‌نام کنید."; hint.classList.remove("hide"); }
} else {
if (label) label.textContent = "ایمیل یا شماره موبایل";
if (input) { input.type = "text"; input.placeholder = "نشانی ایمیل یا شماره موبایل"; }
if (hint) { if (settings && settings.mailerAutoconfirm === false) { hint.textContent = "پس از ثبت‌نام، ایمیل تأیید را باز کنید."; hint.classList.remove("hide"); } else hint.classList.add("hide"); }
}
}
function showVerify(email, text) {
state.pendingEmail = email || "";
setMsg("auth-msg", text || "حساب ساخته شد. برای فعال‌سازی، ایمیل تأیید را باز کنید.");
toggleEl("verify-wrap", !state.pendingEmail);
}
function hideVerify() { state.pendingEmail = ""; toggleEl("verify-wrap", true); }
function resendEmail() {
if (!state.pendingEmail) return;
var btn = $("a-resend");
if (btn) btn.disabled = true;
setMsg("auth-msg", "");
MVEAuth.resendVerification(state.pendingEmail).then(function () {
setMsg("auth-msg", "ایمیل تأیید دوباره فرستاده شد. صندوق ورودی خود را باز کنید.");
}).catch(function (e) {
setMsg("auth-msg", e.message || MSG.generic);
}).then(function () { if (btn) btn.disabled = false; });
}
function request(method, path, body, extra) {
var headers = Object.assign({}, MVEAuth.apiHeaders() || MVEAuth.authHeaders());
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
var fg = $("a-forgot"); if (fg) fg.classList.toggle("hide", signup);
}
function openAuth(mode) {
setMode(mode);
clearErrors($("f-auth"));
setMsg("auth-msg", "");
hideVerify();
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
sitesFailed(r.status === 429 ? MSG.rate : (r.status === 409 ? MSG.conflict : (r.status === 403 || r.status === 404 ? MSG.denied : MSG.generic)));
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
function openRecover() {
setMsg("r-msg", ""); show("v-recover");
}
function openReset() {
setMsg("p-msg", ""); show("v-reset");
}
function submitRecover(ev) {
if (ev && ev.preventDefault) ev.preventDefault();
var email = $("r-email").value.trim(), btn = $("r-submit");
if (!email) { setMsg("r-msg", "ایمیل را وارد کنید."); return; }
btn.disabled = true; setMsg("r-msg", "");
MVEAuth.requestPasswordReset(email).then(function () {
setMsg("r-msg", "پیوند بازیابی گذرواژه به ایمیل شما فرستاده شد.");
}).catch(function (e) { setMsg("r-msg", e.message || MSG.generic); }).then(function () { btn.disabled = false; });
}
function submitReset(ev) {
if (ev && ev.preventDefault) ev.preventDefault();
var pass = $("p-pass").value, btn = $("p-submit");
if (!pass) { setMsg("p-msg", "گذرواژه را وارد کنید."); return; }
btn.disabled = true; setMsg("p-msg", "");
MVEAuth.updatePassword(pass).then(function () {
$("p-pass").value = "";
state.authenticated = true; setMsg("p-msg", "گذرواژه تغییر کرد. وارد شدید.");
loadSites();
}).catch(function (e) { setMsg("p-msg", e.message || MSG.generic); }).then(function () { btn.disabled = false; });
}
function submitAuth(ev) {
if (ev && ev.preventDefault) ev.preventDefault();
var form = $("f-auth");
clearErrors(form);
setMsg("auth-msg", "");
var signup = state.mode === "signup";
var identifier = $("a-email").value.trim();
var password = $("a-pass").value;
var name = $("a-name").value.trim();
if (!identifier) { setMsg("auth-msg", MSG.identifier); return; }
if (!password) { setMsg("auth-msg", MSG.password); return; }
var btn = $("a-submit");
btn.disabled = true;
var action = signup ? MVEAuth.signUp({ identifier: identifier, password: password, display_name: name }) : MVEAuth.signIn({ identifier: identifier, password: password });
action.then(function (result) {
$("a-pass").value = "";
if (signup && result && result.needsVerification) {
var pending = result.identifier || identifier;
var isEmail = String(pending).indexOf("@") > -1;
if (isEmail) showVerify(pending, "حساب ساخته شد. برای فعال‌سازی، ایمیل تأیید را باز کنید. اگر ایمیل را ندیدید، دکمه ارسال دوباره را بزنید.");
else { hideVerify(); setMsg("auth-msg", "حساب ساخته شد. برای فعال‌سازی، پیام تأیید را باز کنید."); }
return;
}
state.authenticated = true;
$("logout").classList.remove("hide");
show("v-sites");
loadSites();
}).catch(function (e) {
$("a-pass").value = "";
if (e.status === 429) { setMsg("auth-msg", MSG.rate); return; }
if (e.status === 401) { setMsg("auth-msg", "ایمیل یا گذرواژه درست نیست."); return; }
setMsg("auth-msg", e.message || MSG.generic);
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
if (r.status === 409) { setMsg("o-msg", MSG.conflict); return; }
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
MVEAuth.signOut().then(function () {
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
function startWithSession() {
state.authenticated = true;
$("logout").classList.remove("hide");
loadSites();
}
function boot() {
$("logout").classList.add("hide");
$("s-retry").classList.add("hide");
$("b-retry").classList.add("hide");
setMode("signup");
show("v-boot");
if (!MVEAuth.isConfigured()) {
state.authenticated = false;
var bootMsg = $("v-boot");
if (bootMsg) bootMsg.textContent = MSG.config;
show("v-boot");
return;
}
MVEAuth.loadSettings().then(function (settings) {
applySettings(settings);
if (settings && settings.disableSignup) setMsg("auth-msg", "ثبت‌نام در حال حاضر غیرفعال است.");
}).catch(function () { applySettings(null); });
var redirect = MVEAuth.consumeRedirect();
if (redirect && redirect.error) {
state.authenticated = false; setMsg("auth-msg", redirect.error); show("v-auth"); return;
}
if (redirect && redirect.recovery) { show("v-reset"); return; }
MVEAuth.restore().then(function (session) {
if (session) { startWithSession(); return; }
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
on("a-resend", "click", resendEmail);
on("a-forgot", "click", openRecover);
on("f-recover", "submit", submitRecover);
on("r-back", "click", function () { show("v-landing"); });
on("f-reset", "submit", submitReset);
on("p-back", "click", function () { show("v-landing"); });
on("go-onboard", "click", openOnboard);
on("o-cancel", "click", function () { show(state.authenticated ? "v-sites" : "v-landing"); });
on("f-onboard", "submit", submitOnboard);
on("s-retry", "click", function () { if (state.authenticated) loadSites(); });
on("b-retry", "click", function () { if (state.authenticated) loadSites(); });
on("logout", "click", logout);
if (typeof document !== "undefined" && $("f-auth")) boot();
