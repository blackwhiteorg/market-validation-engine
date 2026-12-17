// Offline dashboard delivery tests (#722). No network, browser or real customer data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { buildDelivery } from '../website-builder/panel/site-delivery.js';

const HTML = fs.readFileSync(new URL('../website-builder/panel/dashboard.html', import.meta.url), 'utf8');
const JS = fs.readFileSync(new URL('../website-builder/panel/dashboard.js', import.meta.url), 'utf8');
const TECH = /\b(GitHub|Supabase|Issue|PR|Agent|Bot|token|draft|active|archived|failed|blocked|partial|ready-for-preview|published|shop|corporate|catalog)\b/i;
const tick = () => new Promise((r) => setTimeout(r, 0));
const textNoUrl = (el) => el.textContent.replace(/https:\/\/\S+/g, ' ');

function makeEl(tag, copied = {}) {
  const classes = new Set();
  const listeners = {};
  const el = {
    tag, id: '', children: [], _text: '', className: '', disabled: false, href: '', value: '', attrs: {}, style: {},
    classList: {
      toggle(k, on) { if (on === undefined) { classes.has(k) ? classes.delete(k) : classes.add(k); } else if (on) classes.add(k); else classes.delete(k); },
      contains(k) { return classes.has(k); }
    },
    setAttribute(k, v) { el.attrs[k] = String(v); },
    addEventListener(t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    appendChild(c) { el.children.push(c); return c; },
    removeChild(c) { el.children = el.children.filter((x) => x !== c); return c; },
    select() { if (tag === 'textarea') copied.text = el.value; },
    blur() {},
    click() { (listeners.click || []).forEach((fn) => fn()); },
    get textContent() { return el._text + el.children.map((c) => c.textContent).join(' '); },
    set textContent(v) { el._text = String(v); el.children = []; }
  };
  return el;
}

async function mount(sites, { withLib = true } = {}) {
  const ids = ['loading', 'empty', 'list-wrap', 'list', 'pageinfo', 'prev', 'next', 'cd', 'cd-msg', 'cd-retry', 'logout'];
  const elements = Object.fromEntries(ids.map((id) => [id, makeEl('div')]));
  const copied = { text: '' };
  const winListeners = {};
  const doc = {
    cookie: '', body: makeEl('body', copied), execCommand: () => true,
    getElementById: (id) => elements[id],
    createElement: (tag) => makeEl(tag, copied)
  };
  const win = {
    addEventListener(t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
    location: { href: '' }
  };
  if (withLib) win.MVEDelivery = { buildDelivery };
  const calls = [];
  const fetch = async (url, init) => {
    calls.push({ url, method: init.method });
    return { ok: true, status: 200, text: async () => JSON.stringify({ data: sites, page: { page: 1, total_pages: 1 } }) };
  };
  const navigator = { clipboard: { writeText: async (u) => { copied.text = u; } } };
  vm.runInNewContext(JS, { window: win, document: doc, fetch, navigator, Intl, Promise, console, setTimeout, URL }, { filename: 'dashboard.js' });
  for (let i = 0; i < 5; i++) await tick();
  return { elements, win, winListeners, calls, copied };
}

function walk(node, out = []) {
  out.push(node);
  for (const c of node.children || []) walk(c, out);
  return out;
}
const bySite = (list) => Object.fromEntries(list.children.map((c) => [c.attrs['data-site-id'], c]));

const active = (id, name, slug) => ({ id, name, site_type: 'corporate', status: 'active', public_slug: slug, updated_at: '2026-12-17T10:00:00Z' });
const draft = (id, name, tasks) => ({ id, name, site_type: 'shop', status: 'draft', updated_at: '2026-12-17T10:00:00Z', ...(tasks ? { tasks } : {}) });

test('dashboard loads site-delivery.js and keeps safe DOM without storage or route leaks', () => {
  assert.match(HTML, /import\s*\{\s*buildDelivery\s*\}\s*from\s*["']\.\/site-delivery\.js["']/);
  assert.match(JS, /buildDelivery/);
  assert.doesNotMatch(JS, /innerHTML|localStorage|sessionStorage|user_id|\/sites\//);
  assert.doesNotMatch(HTML, /localStorage|sessionStorage/);
});

test('card states: published link only for active site with valid public_slug', async () => {
  const sites = [
    active('s1', 'سایت منتشرشده', 'my-shop'),
    active('s2', 'نشانی نامعتبر', 'bad slug/../x'),
    { id: 's3', name: 'سایت بایگانی', site_type: 'shop', status: 'archived', public_slug: 'old-shop', updated_at: '2026-12-17T10:00:00Z' },
    draft('s4', 'در حال ساخت', null),
    draft('s5', 'آماده بررسی', [{ id: 't1', status: 'ready-for-preview', created_at: '2026-12-17T11:00:00Z' }]),
    draft('s6', 'دارای خطا', [{ id: 't2', status: 'failed', created_at: '2026-12-17T11:00:00Z' }])
  ];
  const { elements, calls } = await mount(sites);
  assert.deepEqual(calls.map((c) => c.url), ['/api/v1/sites?page=1&per_page=12']);
  const cards = bySite(elements.list);
  assert.equal(elements.list.children.length, 6);
  const s1 = walk(cards.s1);
  const links = s1.filter((e) => e.tag === 'a' && /^https:/.test(e.href));
  assert.ok(links.every((a) => a.href === 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/'));
  assert.ok(links.some((a) => a.target === '_blank' && a.rel === 'noopener noreferrer'));
  assert.ok(links.some((a) => a.textContent === 'باز کردن سایت'));
  assert.match(cards.s1.textContent, /منتشر شد/);
  assert.match(cards.s1.textContent, /کپی لینک/);
  assert.match(cards.s1.textContent, /باز کردن سایت/);
  assert.doesNotMatch(textNoUrl(cards.s1), TECH);

  for (const [id, label] of [['s2', /خطا/], ['s3', /بایگانی/], ['s4', /در حال ساخت/], ['s5', /آماده پیش‌نمایش/], ['s6', /خطا/]]) {
    assert.match(cards[id].textContent, label, id);
    assert.equal(walk(cards[id]).some((e) => e.href && /github\.io|blackwhiteorg/.test(e.href)), false, id);
    assert.doesNotMatch(textNoUrl(cards[id]), TECH, id);
  }
  assert.doesNotMatch(elements.list.textContent, /old-shop|bad slug|user_id|other-site/i);
});

test('copy button copies only the published URL and announces Persian status', async () => {
  const { elements, copied } = await mount([active('s1', 'سایت منتشرشده', 'my-shop'), active('s2', 'بدون لینک', '../x')]);
  const cards = bySite(elements.list);
  const btn = walk(cards.s1).find((e) => e.tag === 'button');
  assert.ok(btn && btn.textContent === 'کپی لینک');
  btn.click();
  for (let i = 0; i < 3; i++) await tick();
  assert.equal(copied.text, 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/');
  const msg = walk(cards.s1).find((e) => e.attrs.role === 'status');
  assert.match(msg.textContent, /لینک عمومی کپی شد/);
  const badCopy = walk(cards.s2).find((e) => e.tag === 'button');
  assert.equal(badCopy, undefined);
});

test('delivery renders only after site-delivery module is ready and exposes no other site data', async () => {
  const sites = [active('s1', 'سایت منتشرشده', 'my-shop')];
  const before = await mount(sites, { withLib: false });
  assert.equal(walk(bySite(before.elements.list).s1).some((e) => e.tag === 'button'), false);
  assert.match(bySite(before.elements.list).s1.textContent, /فعال/);
  before.win.MVEDelivery = { buildDelivery };
  before.winListeners['mve:delivery-ready'].forEach((fn) => fn());
  const after = bySite(before.elements.list).s1;
  assert.ok(walk(after).some((e) => e.tag === 'a' && e.href === 'https://blackwhiteorg.github.io/market-validation-engine/sites/my-shop/'));
  assert.match(after.textContent, /منتشر شد/);
  assert.doesNotMatch(after.textContent, /سایت دیگر|user_id|other-site/i);
});
