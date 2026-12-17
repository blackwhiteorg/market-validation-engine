// Customer-facing delivery panel for a published site (issue #683).
// The public URL is built only from a validated site_ref; no raw user text.
import { publicSiteUrl, SITE_REF_RE } from './site-public-pages-url.js';

export const DELIVERY_LABELS = {
  building: 'در حال ساخت',
  preview: 'آماده پیش‌نمایش',
  published: 'منتشر شد',
  error: 'خطا',
  archived: 'بایگانی'
};

const TASK_PREVIEW = new Set(['ready-for-preview', 'awaiting_review', 'needs-customer']);
const TASK_ERROR = new Set(['failed', 'blocked', 'partial']);

export function latestTask(tasks) {
  const rows = Array.isArray(tasks)
    ? tasks.filter((t) => t && typeof t === 'object' && typeof t.status === 'string')
    : [];
  if (!rows.length) return null;
  return rows.reduce((a, b) => {
    const ta = Date.parse(a.created_at || '') || 0;
    const tb = Date.parse(b.created_at || '') || 0;
    return tb >= ta ? b : a;
  });
}

export function buildDelivery({ site, tasks } = {}) {
  const updated = site && typeof site.updated_at === 'string' ? site.updated_at : null;
  const out = (phase, extra = {}) => ({
    phase,
    label: DELIVERY_LABELS[phase],
    url: null,
    updated_at: updated,
    message: '',
    guide: [],
    ...extra
  });
  if (!site || typeof site.id !== 'string' || typeof site.name !== 'string') {
    return out('error', { message: 'اطلاعات سایت در دسترس نیست.', guide: ['دوباره تلاش کنید.'] });
  }
  const status = typeof site.status === 'string' ? site.status : 'draft';
  if (status === 'archived') {
    return out('archived', {
      message: 'این سایت در بایگانی است.',
      guide: ['برای ادامه، درخواست بازیابی یا تغییر ثبت کنید.']
    });
  }
  if (status === 'active') {
    let url = null;
    try {
      if (SITE_REF_RE.test(String(site.public_slug || ''))) url = publicSiteUrl(site.public_slug);
    } catch {
      url = null;
    }
    if (!url) {
      return out('error', {
        message: 'نشانی عمومی سایت کامل نیست. برای بررسی درخواست ثبت کنید.',
        guide: ['ثبت درخواست برای بررسی نشانی سایت.']
      });
    }
    return out('published', {
      url,
      message: 'سایت شما منتشر شد و نشانی عمومی آن آماده است.',
      guide: [
        'نشانی زیر لینک عمومی سایت شماست.',
        'با دکمه «کپی لینک» آن را بردارید یا با «باز کردن سایت» ببینید.',
        'برای تغییر محتوا یا ظاهر، درخواست تغییر ثبت کنید.'
      ]
    });
  }
  const task = latestTask(tasks);
  const ts = task ? task.status : '';
  if (TASK_ERROR.has(ts)) {
    return out('error', {
      message: 'آخرین کار سایت با خطا متوقف شد. درخواست تازه ثبت کنید یا دوباره تلاش کنید.',
      guide: ['ثبت درخواست تازه برای ادامه کار.']
    });
  }
  if (TASK_PREVIEW.has(ts)) {
    return out('preview', {
      message: 'سایت آماده بررسی است؛ پیش از انتشار، نتیجه را تأیید کنید.',
      guide: ['پس از تأیید شما سایت منتشر می‌شود.']
    });
  }
  return out('building', {
    message: 'سایت در حال ساخت است. پس از آماده شدن، لینک عمومی اینجا نمایش داده می‌شود.',
    guide: ['صبر کنید؛ وضعیت در همین صفحه به‌روز می‌شود.']
  });
}
