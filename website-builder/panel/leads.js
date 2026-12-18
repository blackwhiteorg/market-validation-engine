import { MVEAuth } from './supabase-auth.js';
(function () {
  "use strict";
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
  var STATUS = { new: "جدید", contacted: "تماس‌گرفته", qualified: "واجد شرایط", closed: "بسته" };
  var ORDER = ["new", "contacted", "qualified", "closed"];
  var UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  var DATE = new Intl.DateTimeFormat("fa-IR", { year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });
  var MSG = {
    net: "ارتباط برقرار نشد. اتصال خود را بررسی کنید.",
    generic: "خطایی رخ داد. دوباره تلاش کنید.",
    auth: "برای دیدن سرنخ‌ها وارد حساب خود شوید.",
    forbidden: "این بخش برای شما باز نیست.",
    badSite: "شناسه سایت معتبر نیست.",
    saved: "وضعیت ذخیره شد.",
    config: "پیکربندی سامانه کامل نیست. برای پیگیری با پشتیبانی تماس بگیرید."
  };
  var $ = function (id) { return document.getElementById(id); };
  var state = { siteId: "", leads: [], loading: false };
  var siteId = "";
  try {
    siteId = new URLSearchParams(window.location.search).get("id") || "";
  } catch (e) { siteId = ""; }
  state.siteId = UUID_RE.test(siteId) ? siteId : "";

  function request(method, path, body) {
    var headers = Object.assign({}, MVEAuth.apiHeaders() || MVEAuth.authHeaders());
    var opts = { method: method, credentials: "omit", headers: headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      opts.body = JSON.stringify(body);
    }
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
    if (r.status === 422) return "وضعیت انتخاب‌شده معتبر نیست.";
    if (r.status === 409) return "این مورد هم‌زمان تغییر کرده است. دوباره تلاش کنید.";
    return MSG.generic;
  }
  function show(name) {
    ["loading", "error-view", "empty", "list-wrap"].forEach(function (k) {
      $(k).classList.toggle("hide", k !== name);
    });
    $("loading").setAttribute("aria-busy", name === "loading" ? "true" : "false");
  }
  function showError(text) {
    $("error-msg").textContent = text;
    show("error-view");
  }
  function fmtDate(v) {
    var d = new Date(v);
    return isNaN(d.getTime()) ? "" : DATE.format(d);
  }
  function safeLeads(data) {
    if (!data || !Array.isArray(data.data)) return null;
    return data.data.filter(function (l) {
      return l && typeof l.id === "string" && typeof l.message === "string";
    }).map(function (l) {
      return {
        id: l.id,
        name: typeof l.name === "string" && l.name ? l.name : "",
        contact: typeof l.contact === "string" && l.contact ? l.contact : "",
        message: l.message,
        status: typeof l.status === "string" && STATUS[l.status] ? l.status : "new",
        created_at: typeof l.created_at === "string" ? l.created_at : ""
      };
    });
  }
  function renderCard(lead) {
    var card = document.createElement("article");
    card.className = "card lead";
    card.setAttribute("data-lead-id", lead.id);
    var top = document.createElement("div");
    top.className = "top";
    var h = document.createElement("h2");
    h.textContent = lead.name || "بدون نام";
    var tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = STATUS[lead.status] || STATUS.new;
    top.appendChild(h);
    top.appendChild(tag);
    card.appendChild(top);
    var meta = document.createElement("p");
    meta.className = "meta";
    meta.textContent = (lead.created_at ? "زمان ثبت: " + fmtDate(lead.created_at) : "") + (lead.contact ? " · راه تماس: " + lead.contact : "");
    card.appendChild(meta);
    var body = document.createElement("p");
    body.className = "body";
    body.textContent = lead.message;
    card.appendChild(body);
    var row = document.createElement("div");
    row.className = "row";
    var label = document.createElement("label");
    label.textContent = "وضعیت:";
    var sel = document.createElement("select");
    sel.setAttribute("aria-label", "تغییر وضعیت سرنخ");
    ORDER.forEach(function (st) {
      var opt = document.createElement("option");
      opt.value = st;
      opt.textContent = STATUS[st];
      if (st === lead.status) opt.selected = true;
      sel.appendChild(opt);
    });
    var btn = document.createElement("button");
    btn.type = "button";
    btn.className = "btn";
    btn.textContent = "ذخیره وضعیت";
    var note = document.createElement("span");
    note.className = "ok";
    btn.addEventListener("click", function () {
      if (btn.disabled) return;
      btn.disabled = true;
      sel.disabled = true;
      note.textContent = "";
      var next = sel.value;
      request("PATCH", "/sites/" + encodeURIComponent(state.siteId) + "/leads/" + encodeURIComponent(lead.id), { status: next }).then(function (r) {
        if (!r.ok) { note.textContent = errText(r); note.className = "alert"; return; }
        var updated = r.data && r.data.lead && r.data.lead.status ? r.data.lead.status : next;
        if (!STATUS[updated]) updated = next;
        lead.status = updated;
        tag.textContent = STATUS[updated];
        note.textContent = MSG.saved;
        note.className = "ok";
      }).catch(function () {
        note.textContent = MSG.net;
        note.className = "alert";
      }).then(function () {
        btn.disabled = false;
        sel.disabled = false;
        sel.value = lead.status;
      });
    });
    label.appendChild(sel);
    row.appendChild(label);
    row.appendChild(btn);
    row.appendChild(note);
    card.appendChild(row);
    return card;
  }
  function renderList() {
    var list = $("list");
    list.textContent = "";
    state.leads.forEach(function (lead) { list.appendChild(renderCard(lead)); });
  }
  function load() {
    if (!configured) { showError(MSG.config); return; }
    if (!state.siteId) { showError(MSG.badSite); return; }
    if (state.loading) return;
    state.loading = true;
    show("loading");
    request("GET", "/sites/" + encodeURIComponent(state.siteId) + "/leads").then(function (r) {
      if (r.status === 401) { showError(MSG.auth); return; }
      if (!r.ok) { showError(errText(r)); return; }
      var leads = safeLeads(r.data);
      if (!leads) { showError(MSG.generic); return; }
      state.leads = leads;
      if (!leads.length) { show("empty"); return; }
      $("list-status").textContent = "";
      renderList();
      show("list-wrap");
    }).catch(function () { showError(MSG.net); }).then(function () {
      state.loading = false;
    });
  }
  $("retry").addEventListener("click", load);
  load();
})();
