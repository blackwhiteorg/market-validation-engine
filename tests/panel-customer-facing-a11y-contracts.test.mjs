// Offline contract tests for customer-facing text and accessibility of existing panel pages (#714).
// No network, no browser, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STATUS_VIEW, TASK_TYPES, statusView, eventLabel } from '../website-builder/panel/request-center.js';
import { DELIVERY_LABELS, buildDelivery } from '../website-builder/panel/site-delivery.js';
import { TEMPLATES } from '../website-builder/panel/site-creation-wizard.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PANEL = path.join(ROOT, 'website-builder/panel');
const PAGES = ['index.html', 'dashboard.html', 'onboarding.html', 'site-creation-wizard.html', 'site-workspace.html', 'request-center.html'];
const PERSIAN = /[\u0600-\u06FF]/;
const INTERNAL = /\b(GitHub|Supabase|Issue|PR|Pull Request|Agent|Bot|Branch|Commit|Repository|Workflow)\b/i;
const RAW_STATUS = /\b(queued|waiting|claimed|in_progress|awaiting_review|needs-customer|ready-for-preview|published|partial|blocked|failed|done|unverified|draft|active|archived|preview_ready|needs_review|approved|superseded|site_change|publish_request)\b/i;
const read = (name) => fs.readFileSync(path.join(PANEL, name), 'utf8');
const decode = (s) => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const stripTags = (s) => decode(s.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
const noComments = (html) => html.replace(/<!--[\s\S]*?-->/g, '');
const noUrls = (s) => s.replace(/https?:\/\/\S+|www\.\S+/gi, ' ');

function visibleText(html) {
  const src = noComments(html).replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const attrs = [...src.matchAll(/\b(?:placeholder|aria-label|title|alt|value)\s*=\s*"([^"]*)"/gi)].map((m) => decode(m[1]));
  return stripTags(src) + ' ' + attrs.join(' ');
}

function attrsOf(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z][\w-]*)\s*=\s*"([^"]*)"/g)) out[m[1].toLowerCase()] = m[2];
  return out;
}

function pageErrors(name) {
  const html = read(name);
  const src = noComments(html);
  const errors = [];
  const htmlTag = (/<html\b[^>]*>/i.exec(html) || [''])[0];
  const ha = attrsOf(htmlTag);
  if (ha.lang !== 'fa') errors.push('html lang="fa" missing');
  if (ha.dir !== 'rtl') errors.push('html dir="rtl" missing');
  const viewport = /<meta\b[^>]*\bname\s*=\s*"viewport"[^>]*>/i.exec(html);
  if (!viewport || !/width\s*=\s*device-width/i.test(viewport[0])) errors.push('viewport meta missing');
  if (!/<main\b/i.test(html)) errors.push('main landmark missing');
  if (!/<h1\b/i.test(html)) errors.push('h1 missing');
  const visible = visibleText(html);
  if (!PERSIAN.test(visible)) errors.push('no Persian visible text');
  const internal = INTERNAL.exec(noUrls(visible));
  if (internal) errors.push(`internal word in visible text: ${internal[0]}`);
  const raw = RAW_STATUS.exec(noUrls(visible));
  if (raw) errors.push(`raw status key in visible text: ${raw[0]}`);

  // No permanent direct-chat UI. The request form only says that it is NOT direct chat.
  const disclaimer = 'این فرم گفت‌وگوی مستقیم نیست.';
  const chatText = noUrls(visible.replace(disclaimer, ' '));
  const chat = /چت|گفت.?وگوی مستقیم|پیام مستقیم|پیام.?رسان|\b(chat|livechat|messenger)\b/i.exec(chatText);
  if (chat) errors.push(`direct chat UI text found: ${chat[0]}`);
  if (/\b(?:id|class|name)\s*=\s*"[^"]*(?:chat|messenger|livechat|intercom|crisp|tawk)[^"]*"/i.test(src)) errors.push('chat widget markup found');
  if (/<iframe\b/i.test(html)) errors.push('iframe found in panel page');
  if (/\b(WebSocket|EventSource|socket\.io)\b/.test(src)) errors.push('realtime socket usage found');
  return errors;
}

function controlErrors(name) {
  const src = noComments(read(name));
  const errors = [];
  for (const m of src.matchAll(/<(input|select|textarea)\b([^>]*)>/gi)) {
    const tag = '<' + m[1] + m[2] + '>';
    const a = attrsOf(tag);
    if ((a.type || '').toLowerCase() === 'hidden') continue;
    const named = Boolean(a['aria-label'] || a['aria-labelledby']) || (a.id && new RegExp('<label\\b[^>]*\\bfor\\s*=\\s*"' + a.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"', 'i').test(src));
    if (!named) errors.push('control without label/aria: ' + tag);
  }
  for (const m of src.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const a = attrsOf('<button' + m[1] + '>');
    const inner = m[2].replace(/\$\{[^}]*\}/g, ' ');
    const named = PERSIAN.test(stripTags(inner)) || PERSIAN.test(decode(a['aria-label'] || '')) || PERSIAN.test(decode(a.title || '')) || m[2].includes('${');
    if (!named) errors.push('button without accessible Persian name: ' + stripTags(m[2]).slice(0, 40));
  }
  // Selectable choice buttons (data-type / data-tpl) must expose their pressed state.
  for (const m of src.matchAll(/<button\b([^>]*)>/gi)) {
    if (/\bdata-(type|tpl)\s*=/.test(m[1]) && !/aria-pressed/.test(m[1])) errors.push('choice button without aria-pressed: ' + m[1].trim().slice(0, 60));
  }
  // Error containers must be announced.
  for (const m of src.matchAll(/<(p|div)\b([^>]*)>/gi)) {
    const a = attrsOf('<' + m[1] + m[2] + '>');
    const cls = a.class || '';
    if (/\b(err|alert)\b/.test(cls) && !(a.role === 'alert' || a['aria-live'])) errors.push('error container without role=alert/aria-live: class="' + cls + '"');
  }
  return errors;
}

function stringLiteralsWithPersian(js) {
  const out = [];
  for (const re of [/'((?:[^'\\]|\\.)*)'/g, /"((?:[^"\\]|\\.)*)"/g, /`((?:[^`\\]|\\.)*)`/g]) {
    for (const m of js.matchAll(re)) if (PERSIAN.test(m[1])) out.push(m[1]);
  }
  return out;
}

test('existing panel pages: RTL/Persian, viewport, labels, no internal words, no direct chat', () => {
  for (const name of PAGES) assert.ok(fs.existsSync(path.join(PANEL, name)), 'missing page ' + name);
  for (const name of PAGES) assert.deepEqual(pageErrors(name), [], name);
});

test('existing panel pages: controls, choice buttons and error containers are accessible', () => {
  for (const name of PAGES) assert.deepEqual(controlErrors(name), [], name);
});

test('request center states it is not direct chat and has no raw status keys in visible text', () => {
  const html = read('request-center.html');
  assert.ok(html.includes('این فرم گفت‌وگوی مستقیم نیست.'));
  assert.doesNotMatch(html, /typeLabel[^\n]*\|\|\[k,k\]/);
});

test('panel label maps and visible JS strings use Persian, not internal words or raw keys', () => {
  const files = fs.readdirSync(PANEL).filter((f) => /\.(html|js|mjs)$/.test(f));
  for (const f of files) {
    const text = read(f);
    let lits;
    if (f.endsWith('.html')) lits = [...noComments(text).matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].flatMap((m) => stringLiteralsWithPersian(m[1]));
    else lits = stringLiteralsWithPersian(text);
    for (const raw of lits) {
      let s = raw;
      for (let i = 0; i < 3; i++) s = s.replace(/\$\{[^{}]*\}/g, ' ');
      s = noUrls(s);
      const bad = INTERNAL.exec(s) || RAW_STATUS.exec(s);
      assert.equal(bad, null, `${f}: visible string has "${bad && bad[0]}": ${raw.slice(0, 80)}`);
    }
  }
  for (const [k, v] of Object.entries(STATUS_VIEW)) {
    assert.ok(PERSIAN.test(v), 'Persian label expected for ' + k);
    assert.notEqual(v, k);
    assert.equal(INTERNAL.test(v), false, 'internal word in status label: ' + v);
    assert.equal(RAW_STATUS.test(v), false, 'raw key in status label: ' + v);
  }
  for (const [k, l] of TASK_TYPES) {
    assert.ok(PERSIAN.test(l), 'Persian task type expected for ' + k);
    assert.equal(INTERNAL.test(l), false);
  }
  for (const [k, v] of Object.entries(DELIVERY_LABELS)) {
    assert.ok(PERSIAN.test(v), 'Persian delivery label expected for ' + k);
    assert.equal(INTERNAL.test(v), false);
  }
  for (const t of TEMPLATES) {
    assert.ok(PERSIAN.test(t.type_label) && PERSIAN.test(t.title));
    assert.equal(INTERNAL.test(t.type_label + ' ' + t.title), false);
  }
  assert.ok(PERSIAN.test(statusView('unknown-status').label));
  assert.ok(PERSIAN.test(eventLabel({ event_type: 'unknown.event' })));
  const fallback = buildDelivery({ site: { id: 's', name: 'نمونه', status: 'active', public_slug: '' }, tasks: [] });
  assert.ok(PERSIAN.test(fallback.label + fallback.message + fallback.guide.join(' ')));
});

test('contract checks detect real violations', () => {
  const bad = read('dashboard.html')
    .replace('<html lang="fa" dir="rtl">', '<html lang="en" dir="ltr">')
    .replace('<meta name="viewport" content="width=device-width,initial-scale=1">', '')
    .replace('<main class="wrap">', '<div class="wrap">')
    .replace('<h1>سایت‌های من</h1>', '<h1>GitHub Issues</h1><div id="live-chat"></div>');
  const c = read('request-center.html')
    .replace('aria-pressed="${s.draft.task_type===k}"', '')
    .replace('<p id="text-err" class="err" role="alert">', '<p id="text-err" class="err">')
    .replace('<label for="site">سایت</label>', '');
  const orig = fs.readFileSync;
  try {
    fs.readFileSync = (p, enc) => {
      const name = path.basename(String(p));
      if (name === 'dashboard.html') return bad;
      if (name === 'request-center.html') return c;
      return orig(p, enc);
    };
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('lang="fa"')));
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('dir="rtl"')));
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('viewport')));
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('main landmark')));
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('internal word')));
    assert.ok(pageErrors('dashboard.html').some((e) => e.includes('chat')));
    assert.ok(controlErrors('request-center.html').some((e) => e.includes('aria-pressed')));
    assert.ok(controlErrors('request-center.html').some((e) => e.includes('role=alert')));
    assert.ok(controlErrors('request-center.html').some((e) => e.includes('control without label')));
  } finally {
    fs.readFileSync = orig;
  }
});
