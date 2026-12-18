// Customer-facing shop orders view for the site owner. Pure helpers; no network, no storage.
export const ORDER_STATUS = {
  pending: 'در انتظار بررسی', new: 'جدید', paid: 'پرداخت‌شده', confirmed: 'تأییدشده',
  processing: 'در حال آماده‌سازی', shipped: 'ارسال‌شده', completed: 'تکمیل‌شده', cancelled: 'لغوشده'
};
export const orderStatusLabel = (v) => ORDER_STATUS[String(v || '').toLowerCase()] || 'در حال بررسی';
export function orderMoneyText(amount, currency) {
  const n = Number(amount), cur = String(currency || '').toUpperCase();
  const unit = cur === 'IRT' || cur === 'TOMAN' ? 'تومان' : 'ریال';
  const value = Number.isFinite(n) ? n : 0;
  let formatted = String(value);
  try { formatted = value.toLocaleString('fa-IR', { maximumFractionDigits: 2 }); } catch {}
  return formatted + ' ' + unit;
}
export function renderShopOrders({ section, orders = [], esc = (v) => String(v ?? ''), fmt = (v) => String(v ?? ''), alert = (m) => `<p role="alert">${m}</p>` } = {}) {
  const os = section || { state: 'loading' };
  const list = Array.isArray(orders) ? orders : [];
  const numFmt = (v) => { const n = Number(v); return Number.isFinite(n) ? n.toLocaleString('fa-IR') : String(v ?? ''); };
  if (!section || os.state === 'loading') return '<p class="muted">در حال بارگذاری سفارش‌ها…</p>';
  if (os.state === 'error') return alert(os.message || 'بارگذاری سفارش‌ها انجام نشد. دوباره تلاش کنید.');
  if (os.state === 'unavailable') return '<p class="muted">فهرست سفارش‌ها هنوز در دسترس نیست.</p>';
  if (os.state !== 'ready') return '';
  if (!list.length) return '<p class="muted">هنوز سفارشی ثبت نشده است.</p>';
  return `<div class="stack">${list.map((o) => {
    const its = Array.isArray(o.items) ? o.items : [];
    const rows = its.length
      ? `<ul class="list">${its.map((it) => `<li><span>${esc(it.title || it.title_snapshot || 'کالا')} × ${esc(numFmt(it.quantity))}</span><span>${esc(orderMoneyText(it.unit_price, o.currency))}</span></li>`).join('')}</ul>`
      : '<p class="muted">اقلام این سفارش در دسترس نیست.</p>';
    const contact = [o.customer_name, o.customer_contact].filter(Boolean).map((v) => esc(v)).join(' · ');
    return `<article class="card pad" data-order-id="${esc(o.id)}"><p><span class="badge">${esc(orderStatusLabel(o.status))}</span>${o.created_at ? ` · ${esc(fmt(o.created_at))}` : ''}</p>${o.public_ref ? `<p class="muted">شماره سفارش: ${esc(o.public_ref)}</p>` : ''}<p><b>جمع کل:</b> ${esc(orderMoneyText(o.total_amount, o.currency))}</p>${contact ? `<p><b>اطلاعات تماس:</b> ${contact}</p>` : ''}${o.note ? `<p><b>توضیح مشتری:</b> ${esc(o.note)}</p>` : ''}<h3 class="h3">اقلام سفارش</h3>${rows}</article>`;
  }).join('')}</div>`;
}
