// Offline HTML contract tests for the panel auth/site-create page (#445).
// No network, no browser, no real data.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const HTML = path.join(ROOT, 'website-builder/panel/index.html');
const APP = path.join(ROOT, 'website-builder/panel/app.js');
const skip = !fs.existsSync(HTML) && 'website-builder/panel/index.html تا ادغام PR #393 در main نیست';

// Contract floor from the auth/site-create client flow (#394).
const REQUIRED_IDS = [
  'v-landing', 'v-auth', 'v-onboard', 'v-sites', 'v-loading', 'v-boot', 'logout',
  'tab-signup', 'tab-login', 'name-wrap', 'a-email', 'a-pass', 'a-name', 'a-submit',
  'a-back', 'auth-msg', 'f-auth', 'o-msg', 'f-onboard', 'o-desc', 'o-name', 'o-type',
  'o-submit', 'o-cancel', 'go-onboard', 'go-signup', 'go-login', 's-msg', 's-list',
  's-retry', 'b-msg', 'b-retry',
];
const REQUIRED_FORMS = ['f-auth', 'f-onboard'];
const TECH_WORDS = /\b(GitHub|Issue|PR|Agent|Pull Request|Merge|Bot)\b/i;

function parseHtml(html) {
  const noCode = html.replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, '');
  const ids = new Set([...html.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]));
  const forms = new Set([...html.matchAll(/<form\b[^>]*\bid\s*=\s*["']([^"']+)["'][^>]*>/gi)].map((m) => m[1]));
  const textAttrs = [...noCode.matchAll(/\b(?:placeholder|aria-label|title|alt|value)\s*=\s*"([^"]*)"/gi)].map((m) => m[1]);
  const visible = (noCode.replace(/<[^>]+>/g, ' ') + ' ' + textAttrs.join(' '))
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
  const labels = [...noCode.matchAll(/<label\b[^>]*>([\s\S]*?)<\/label>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const buttons = [...noCode.matchAll(/<button\b[^>]*>([\s\S]*?)<\/button>/gi)]
    .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim());
  return { ids, forms, visible, labels, buttons };
}

function idsFromApp(js) {
  const out = new Set();
  for (const re of [
    /getElementById\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bbyId\s*\(\s*["']([^"']+)["']\s*\)/g,
    /querySelector(?:All)?\s*\(\s*["']#([A-Za-z0-9_-]+)["']\s*\)/g,
  ]) for (const m of js.matchAll(re)) out.add(m[1]);
  return out;
}

export function checkContract(html, appJs = '', baseIds = REQUIRED_IDS, baseForms = REQUIRED_FORMS) {
  const { ids, forms, visible, labels, buttons } = parseHtml(html);
  const errors = [];
  const htmlTag = /<html\b[^>]*>/i.exec(html)?.[0] || '';
  if (!/\blang\s*=\s*["']fa["']/i.test(htmlTag)) errors.push('html lang="fa" missing');
  if (!/\bdir\s*=\s*["']rtl["']/i.test(htmlTag)) errors.push('html dir="rtl" missing');
  const required = new Set([...baseIds, ...idsFromApp(appJs)]);
  for (const id of [...required].sort()) if (!ids.has(id)) errors.push(`missing id: ${id}`);
  for (const form of baseForms) if (!forms.has(form)) errors.push(`missing form: ${form}`);
  if (appJs) {
    for (const m of appJs.matchAll(/getElementById\s*\(\s*["'](f-[A-Za-z0-9_-]+)["']\s*\)/g)) {
      if (!forms.has(m[1])) errors.push(`missing form referenced by app.js: ${m[1]}`);
    }
  }
  const tech = TECH_WORDS.exec(visible);
  if (tech) errors.push(`technical word in visible text: ${tech[0]}`);
  if (!/[\u0600-\u06FF]/.test(visible)) errors.push('no Persian text');
  if (!labels.length) errors.push('no Persian labels');
  for (const label of labels) if (!/[\u0600-\u06FF]/.test(label)) errors.push(`non-Persian label: ${label}`);
  for (const button of buttons) if (!/[\u0600-\u06FF]/.test(button)) errors.push(`non-Persian button: ${button}`);
  return errors;
}

test('contract checker detects Persian page and reports violations', () => {
  const good = `<!doctype html><html lang="fa" dir="rtl"><body>
    <form id="f-auth"><label>ایمیل</label><input id="a-email" placeholder="نشانی ایمیل"><button id="a-submit">ورود</button></form>
    <form id="f-onboard"><label>نام سایت</label><input id="o-name"><button id="o-submit">ساخت سایت</button></form>
  </body></html>`;
  assert.deepEqual(checkContract(good, '', [], []), []);
  const bad = `<!doctype html><html lang="en" dir="ltr"><body>
    <form id="f-auth"><label>Email</label><button>Issue on GitHub</button></form>
  </body></html>`;
  const errs = checkContract(bad, '', ['a-email'], ['f-onboard']);
  for (const needle of ['lang="fa"', 'dir="rtl"', 'missing id: a-email', 'missing form: f-onboard', 'technical word', 'no Persian']) {
    assert.ok(errs.some((e) => e.includes(needle)), `expected error containing ${needle}: ${errs.join('; ')}`);
  }
  const app = `document.getElementById('x-extra'); document.getElementById('f-extra');`;
  const errs2 = checkContract(good, app, [], []);
  assert.ok(errs2.includes('missing id: x-extra'));
  assert.ok(errs2.includes('missing form referenced by app.js: f-extra'));
});

test('index.html matches app.js ids, forms, RTL and Persian labels offline', { skip }, () => {
  const html = fs.readFileSync(HTML, 'utf8');
  const appJs = fs.existsSync(APP) ? fs.readFileSync(APP, 'utf8') : '';
  assert.deepEqual(checkContract(html, appJs), []);
});
