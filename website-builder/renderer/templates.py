"""Server-side HTML renderer for the corporate and catalog archetypes.

Data comes only from a validated schema_version 1 snapshot (content_schema.py).
The renderer never invents content: missing data becomes an explicit empty state.
Every text value is HTML-escaped on output.
"""
import base64
import html as _html
import json
import re
from urllib.parse import urlsplit

try:
    from . import content_schema as cs
except ImportError:  # loaded as a standalone module (tests)
    import content_schema as cs

ARCHETYPES = ("corporate", "catalog", "shop")
TOKEN_DEFAULTS = {
    "bg": "#f4f6f9", "surface": "#ffffff", "border": "#dbe3ec",
    "ink": "#17202b", "muted": "#5b6b7f", "primary": None,
}
PRIMARY = {"corporate": "#0b2545", "catalog": "#2b2117", "shop": "#8f2d56"}
MAX_WIDTH = "1120px"
DEMO_MARK = "غیرواقعی"
EMPTY_SERVICES = "هنوز خدمتی ثبت نشده است."
EMPTY_PRODUCTS = "هنوز محصولی اضافه نشده است."
EMPTY_CATEGORY = "در این دسته محصولی وجود ندارد."
EMPTY_CART = "سبد خرید خالی است؛ سفارش واقعی ثبت نمی‌شود."
CART_PAYMENT_NOTE = "پرداخت آنلاین در این نسخه فعال نیست؛ سفارش فقط به‌صورت درخواست ثبت می‌شود."
STOCK_LABEL = {"in_stock": "موجود", "out_of_stock": "ناموجود", "unknown": "وضعیت موجودی نامشخص"}

CSS = """
*,*::before,*::after{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--mve-bg);color:var(--mve-ink);
font-family:Tahoma,system-ui,sans-serif;font-size:14px;line-height:1.6}
a{color:var(--mve-action);text-decoration:none}
a:hover{text-decoration:underline}
:focus-visible{outline:3px solid #0e7c86;outline-offset:2px}
.mve-demo{background:#fff7e0;border-bottom:1px solid #d9a400;padding:8px 16px;text-align:center}
.mve-wrap{max-width:var(--mve-max);margin:0 auto;padding:0 16px}
.mve-head{background:var(--mve-surface);border-bottom:1px solid var(--mve-border)}
.mve-head .mve-wrap{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;min-height:56px}
.mve-brand{font-size:18px;font-weight:bold;color:var(--mve-primary)}
.mve-nav{display:flex;flex-wrap:wrap;gap:4px}
.mve-nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 10px;border-radius:8px}
.mve-nav a[aria-current=page]{background:var(--mve-bg);font-weight:bold}
.mve-main{padding:16px 0}
.mve-section{margin:0 0 24px}
.mve-section h1{font-size:22px;margin:0 0 8px}
.mve-section h2{font-size:17px;margin:0 0 8px}
.mve-section h3{font-size:15px;margin:0 0 6px}
.mve-card{background:var(--mve-surface);border:1px solid var(--mve-border);border-radius:12px;padding:12px}
.mve-grid{display:grid;grid-template-columns:1fr;gap:16px}
.mve-hero{background:var(--mve-surface);border:1px solid var(--mve-border);border-radius:14px;padding:16px}
.mve-hero.centered{text-align:center}
.mve-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;
padding:0 16px;border-radius:8px;border:1px solid var(--mve-primary);font-weight:bold}
.mve-btn.primary{background:var(--mve-primary);color:#fff}
.mve-btn.outline{color:var(--mve-primary);background:var(--mve-surface)}
.mve-actions{display:grid;grid-template-columns:1fr;gap:8px;margin-top:12px}
.mve-muted{color:var(--mve-muted);font-size:12px}
.mve-chips{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 12px;padding:0;list-style:none}
.mve-chips a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;
border:1px solid var(--mve-border);border-radius:8px;background:var(--mve-surface)}
.mve-chips a[aria-current=true]{border-color:var(--mve-primary);font-weight:bold}
.mve-price{font-weight:bold;color:var(--mve-primary)}
.mve-attrs{margin:8px 0;padding:0;list-style:none}
.mve-attrs li{border-bottom:1px solid var(--mve-border);padding:4px 0}
.mve-basket{width:100%;border-collapse:collapse;margin:12px 0}
.mve-basket th,.mve-basket td{border-bottom:1px solid var(--mve-border);padding:8px;text-align:right}
.mve-qty{min-height:44px;width:72px;border:1px solid var(--mve-border);border-radius:8px;padding:4px}
.mve-form{display:grid;gap:8px;margin-top:12px}
.mve-form input,.mve-form textarea{min-height:44px;border:1px solid var(--mve-border);border-radius:8px;padding:8px;font:inherit}
.mve-empty{background:var(--mve-surface);border:1px dashed var(--mve-border);border-radius:12px;
padding:16px;color:var(--mve-muted)}
.mve-foot{background:var(--mve-surface);border-top:1px solid var(--mve-border);padding:16px 0;margin-top:24px}
.mve-media{background:var(--mve-bg);border:1px solid var(--mve-border);border-radius:12px;
min-height:120px;display:flex;align-items:center;justify-content:center;color:var(--mve-muted)}
@media (min-width:480px){.mve-grid.products{grid-template-columns:repeat(2,1fr)}}
@media (min-width:700px){.mve-main{padding:24px 0}.mve-section{margin-bottom:32px}
.mve-grid.services{grid-template-columns:repeat(3,1fr)}.mve-actions{display:flex;gap:8px}}
@media (min-width:900px){.mve-grid.products{grid-template-columns:repeat(3,1fr)}}
"""


FORM_DISABLED_MSG = "ارسال فرم فعال نیست؛ پیکربندی عمومی سایت کامل نیست."
FORM_EMPTY_MSG = "برای ثبت سفارش، سبد خرید نباید خالی باشد."
FORM_PRICE_MSG = "ثبت سفارش برای کالاهای بدون قیمت فعال نیست."
CLIENT_SRC = "/assets/public-form-client.js"
KEY_RE = re.compile(r"^sb_publishable_[A-Za-z0-9_-]{8,}$")
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")


def _key_ok(key):
    if not key or re.search(r"[\s\x00-\x1f\x7f]", key):
        return False
    if KEY_RE.match(key):
        return True
    parts = key.split(".")
    if len(parts) != 3:
        return False
    try:
        raw = parts[1].replace("-", "+").replace("_", "/")
        raw += "=" * (-len(raw) % 4)
        return json.loads(base64.urlsafe_b64decode(raw).decode("utf-8")).get("role") == "anon"
    except Exception:
        return False


def public_form_config(snap, site_ref=None):
    raw = snap.get("public_config") if isinstance(snap, dict) else None
    if not isinstance(raw, dict):
        return None
    api = raw.get("api_base") or ""
    key = raw.get("publishable_key") or ""
    slug = (raw.get("site_slug") or site_ref or "").strip().lower()
    if not api or not _key_ok(key) or not SLUG_RE.match(slug):
        return None
    if re.search(r"[\s\x00-\x1f\x7f]", api):
        return None
    try:
        u = urlsplit(api)
        path = u.path.rstrip("/")
    except ValueError:
        return None
    if (u.scheme != "https" or not u.netloc or u.username is not None or u.password is not None
            or u.query or u.fragment or path != "/functions/v1/website-builder-api"):
        return None
    return {"api_base": u.scheme + "://" + u.netloc + path, "publishable_key": key,
            "site_slug": slug, "site_type": snap.get("site_type", "corporate")}


def _form_status(enabled, message):
    return '<p class="mve-muted" dir="rtl" data-wb-status role="status">%s</p>' % (
        "" if enabled else esc(message))


def esc(value):
    return _html.escape("" if value is None else str(value), quote=True)


def tokens_css(tokens, site_type):
    merged = dict(TOKEN_DEFAULTS)
    merged["primary"] = PRIMARY[site_type]
    merged.update(tokens or {})
    merged["action"] = "#0e7c86"
    merged["max"] = MAX_WIDTH
    body = ";".join("--mve-%s:%s" % (k, v) for k, v in sorted(merged.items()))
    return ":root{" + body + "}"


def is_demo(content):
    def walk(v):
        if isinstance(v, str):
            return DEMO_MARK in v
        if isinstance(v, dict):
            return any(walk(x) for x in v.values())
        if isinstance(v, list):
            return any(walk(x) for x in v)
        return False
    return walk(content)


def format_price(product, demo=False):
    price = product.get("price")
    if price is None:
        return None
    text = "{:,}".format(price)
    if demo or DEMO_MARK in (product.get("name") or ""):
        return "قیمت نمایشی: %s تومان (غیرواقعی)" % text
    return "%s تومان" % text


def copy_of(content, ref, default=""):
    if not ref:
        return default
    parts = ref.split(".")
    if len(parts) == 2:
        page = content.get("pages", {}).get(parts[0], {})
        return page.get("copy", {}).get(parts[1], default)
    return default


def products_for(content, category_slug=None, featured=False):
    cats = content.get("categories", [])
    by_slug = {c.get("slug"): c for c in cats}
    products = content.get("products", [])
    if category_slug is not None:
        cat = by_slug.get(category_slug)
        if not cat:
            return []
        cid = cat.get("id", cat.get("slug"))
        return [p for p in products if p.get("category_id") == cid]
    return products


def _media_block(media_ids, label):
    if not media_ids:
        return ""
    items = "".join(
        '<div class="mve-media" data-media-id="%s" role="img" aria-label="%s">%s</div>'
        % (esc(m), esc(label), esc(label)) for m in media_ids)
    return '<div class="mve-grid">%s</div>' % items


def _section_menu(ctx, sec):
    links = ctx["links"]
    current = ctx["path"]
    nav = "".join(
        '<a href="%s"%s>%s</a>' % (esc(href), ' aria-current="page"' if href == current else "", esc(label))
        for href, label in links)
    cart = ""
    if ctx["site_type"] == "shop" and sec.get("options", {}).get("show_cart", False):
        cart = '<a class="mve-basket-link" href="/cart"%s>سبد خرید</a>' % (' aria-current="page"' if current == "/cart" else "")
    return ('<header class="mve-head"><div class="mve-wrap">'
            '<span class="mve-brand">%s</span>'
            '<nav class="mve-nav" aria-label="ناوبری اصلی">%s</nav>%s'
            '</div></header>') % (esc(ctx["business"].get("name", "")), nav, cart)


def _section_hero(ctx, sec):
    content = ctx["content"]
    title = copy_of(content, sec.get("content_ref"), "") or ctx["business"].get("tagline", "")
    body = ctx["business"].get("description", "")
    variant = sec.get("variant", "split")
    if variant == "centered":
        variant = " centered"
    else:
        variant = ""
    media = ""
    if sec.get("options", {}).get("show_media", True):
        media = _media_block(ctx["hero_media"], ctx["business"].get("name", "") or "تصویر")
    cta = '<div class="mve-actions"><a class="mve-btn primary" href="/contact">تماس با ما</a></div>'
    if ctx["site_type"] in ("catalog", "shop"):
        cta = '<div class="mve-actions"><a class="mve-btn primary" href="/products">مشاهده محصولات</a></div>'
    return ('<section class="mve-section mve-hero%s">%s%s%s%s</section>'
            % (variant, "<h1>%s</h1>" % esc(title) if title else "",
               "<p>%s</p>" % esc(body) if body else "", media, cta))


def _section_features(ctx, sec):
    services = ctx["content"].get("services", [])
    if not services:
        return '<section class="mve-section"><p class="mve-empty">%s</p></section>' % esc(EMPTY_SERVICES)
    variant = sec.get("variant", "cards")
    items = []
    for s in services:
        media = _media_block(s.get("media_ids", []), s.get("title", "") or "تصویر")
        items.append('<article class="mve-card"><h3>%s</h3><p>%s</p>%s</article>'
                     % (esc(s.get("title", "")), esc(s.get("summary", "")), media))
    return '<section class="mve-section"><h2>خدمات</h2><div class="mve-grid services %s">%s</div></section>' % (
        esc(variant), "".join(items))


def _section_text(ctx, sec):
    page = ctx["content"].get("pages", {}).get(ctx["page_id"], {})
    title = page.get("title", "")
    copy = page.get("copy", {}).get("body", "") or copy_of(ctx["content"], sec.get("content_ref"), "")
    body = copy or (ctx["business"].get("description", "") if ctx["page_id"] == "about" else "")
    if not title and not body:
        return ""
    return '<section class="mve-section">%s%s</section>' % (
        "<h2>%s</h2>" % esc(title) if title else "", "<p>%s</p>" % esc(body) if body else "")


def _section_gallery(ctx, sec):
    media = ctx["media"] if ctx["page_id"] == "about" else ctx["product_media"]
    if not media:
        return ""
    return '<section class="mve-section">%s</section>' % _media_block(media, "تصویر")


def _section_cta(ctx, sec):
    variant = sec.get("variant", "primary")
    if ctx["site_type"] in ("catalog", "shop"):
        href, label = "/products", "مشاهده محصولات"
    else:
        href, label = "/contact", "تماس با ما"
    return ('<section class="mve-section"><div class="mve-card mve-actions">'
            '<a class="mve-btn %s" href="%s">%s</a></div></section>') % (esc(variant), href, esc(label))


def _section_contact(ctx, sec):
    contact = ctx["business"].get("contact", {})
    rows = []
    labels = (("phone", "تلفن"), ("email", "ایمیل"), ("address", "نشانی"), ("website", "وب‌سایت"))
    for key, label in labels:
        if contact.get(key):
            rows.append("<li>%s: %s</li>" % (esc(label), esc(contact[key])))
    if not rows:
        body = '<p class="mve-empty">اطلاعات تماس هنوز ثبت نشده است.</p>'
    else:
        body = '<ul class="mve-attrs">%s</ul>' % "".join(rows)
    if ctx.get("demo"):
        return ('<section class="mve-section"><h2>تماس</h2><div class="mve-card">%s'
                '<p class="mve-muted">فرم تماس در این نسخه فعال نیست.</p></div></section>') % body
    enabled = bool(ctx.get("public_config"))
    state = "ready" if enabled else "disabled"
    disabled = "" if enabled else " disabled"
    form = ('<form class="mve-form" method="post" data-wb-form="lead" data-wb-state="%s">'
            '<label>نام<input name="name" maxlength="160" autocomplete="name"></label>'
            '<label>تلفن<input name="phone" type="tel" maxlength="40" autocomplete="tel"></label>'
            '<label>ایمیل<input name="email" type="email" maxlength="254" autocomplete="email"></label>'
            '<label>پیام<textarea name="message" maxlength="4000" required></textarea></label>'
            '<input type="hidden" name="source" value="site_form">'
            '<button class="mve-btn primary" type="submit"%s>ارسال پیام</button>%s</form>') % (
                state, disabled, _form_status(enabled, FORM_DISABLED_MSG))
    return ('<section class="mve-section"><h2>تماس</h2><div class="mve-card">%s%s</div></section>'
            % (body, form))


def _section_footer(ctx, sec):
    links = "".join('<a href="%s">%s</a> ' % (esc(h), esc(l)) for h, l in ctx["links"][:4])
    return ('<footer class="mve-foot"><div class="mve-wrap"><p>%s</p>'
            '<p class="mve-muted">%s</p></div></footer>') % (esc(ctx["business"].get("name", "")), links)


def _section_products_grid(ctx, sec):
    category = ctx.get("category_slug")
    products = products_for(ctx["content"], category)
    show_price = sec.get("options", {}).get("show_price", True)
    chips = ['<a href="/products"%s>همه</a>' % (' aria-current="true"' if ctx["path"] == "/products" else "")]
    cats = ctx["content"].get("categories", [])
    for c in cats:
        slug = c.get("slug")
        if products_for(ctx["content"], slug):
            chips.append('<a href="/products/%s"%s>%s</a>' % (
                esc(slug), ' aria-current="true"' if ctx["path"] == "/products/" + slug else "",
                esc(c.get("name", ""))))
    if not products:
        message = EMPTY_CATEGORY if category else EMPTY_PRODUCTS
        grid = '<p class="mve-empty">%s</p>' % esc(message)
    else:
        cards = []
        for p in products:
            price = ""
            if show_price:
                text = format_price(p, ctx["demo"])
                price = '<p class="mve-price">%s</p>' % esc(text) if text else ""
            cards.append('<article class="mve-card"><h3><a href="/products/%s">%s</a></h3>'
                         '<p>%s</p>%s<p class="mve-muted">%s</p></article>' % (
                             esc(p.get("slug", "")), esc(p.get("name", "")),
                             esc(p.get("summary", "")), price,
                             esc(STOCK_LABEL[p.get("stock_status", "unknown")])))
        grid = '<div class="mve-grid products">%s</div>' % "".join(cards)
    count = '<p class="mve-muted">%d محصول</p>' % len(products)
    return ('<section class="mve-section"><ul class="mve-chips">%s</ul>%s%s</section>'
            % ("".join(chips), count, grid))


def _section_product_detail(ctx, sec):
    product = ctx.get("product")
    if not product:
        return '<section class="mve-section"><p class="mve-empty">%s</p></section>' % esc(EMPTY_PRODUCTS)
    if ctx["site_type"] not in ("catalog", "shop"):
        return ""
    show_price = sec.get("options", {}).get("show_price", True)
    parts = ['<h1>%s</h1>' % esc(product.get("name", ""))]
    if product.get("summary"):
        parts.append("<p>%s</p>" % esc(product.get("summary", "")))
    if product.get("description"):
        parts.append("<p>%s</p>" % esc(product.get("description", "")))
    if product.get("media_ids"):
        parts.append(_media_block(product.get("media_ids", []), product.get("name", "") or "تصویر"))
    attrs = product.get("attributes", [])
    if attrs:
        rows = []
        for a in attrs:
            if set(a) == {"name", "value"}:
                rows.append("<li>%s: %s</li>" % (esc(a["name"]), esc(a["value"])))
            else:
                pairs = ["%s: %s" % (esc(k), esc(v)) for k, v in a.items()]
                rows.append("<li>%s</li>" % " — ".join(pairs))
        parts.append('<ul class="mve-attrs">%s</ul>' % "".join(rows))
    if show_price:
        text = format_price(product, ctx["demo"])
        if text:
            parts.append('<p class="mve-price">%s</p>' % esc(text))
    parts.append('<p>%s</p>' % esc(STOCK_LABEL[product.get("stock_status", "unknown")]))
    if ctx["site_type"] == "shop" and sec.get("options", {}).get("show_cart_action", True):
        parts.append('<div class="mve-actions"><a class="mve-btn primary" href="/cart?add=%s">افزودن به سبد</a></div>' % esc(product.get("slug", "")))
    else:
        parts.append('<div class="mve-actions"><a class="mve-btn primary" href="/contact">درخواست اطلاعات</a></div>')
    return '<section class="mve-section"><div class="mve-card">%s</div></section>' % "".join(parts)


def _cart_rows(content, cart_items, demo):
    products = content.get("products", [])
    by_slug = {p.get("slug"): p for p in products}
    by_id = {p.get("id", p.get("slug")): p for p in products}
    rows, total, priced = [], 0, True
    for item in cart_items or []:
        pid = item.get("product_id")
        qty = item.get("qty")
        product = by_slug.get(pid) or by_id.get(pid)
        if not product or not isinstance(qty, int) or not (1 <= qty <= 999):
            continue
        price = product.get("price")
        if price is None:
            priced = False
            amount = "نامشخص"
        else:
            total += price * qty
            text = format_price({"price": price * qty}, demo)
            amount = text or "-"
        rows.append((product, qty, amount))
    return rows, (total if priced and rows else None)


def _section_cart(ctx, sec):
    rows, total = _cart_rows(ctx["content"], ctx.get("cart_items"), ctx["demo"])
    if not rows:
        body = '<p class="mve-empty">%s</p>' % esc(EMPTY_CART)
    else:
        trs = []
        for product, qty, amount in rows:
            trs.append('<tr><td><a href="/products/%s">%s</a></td><td><input class="mve-qty" type="number" name="qty_%s" min="1" max="999" value="%d" aria-label="تعداد"></td><td>%s</td></tr>' % (
                esc(product.get("slug", "")), esc(product.get("name", "")), esc(product.get("slug", "")), qty, esc(amount)))
        total_text = "نامشخص" if total is None else esc(format_price({"price": total}, ctx["demo"]) or "-")
        body = ('<table class="mve-basket"><thead><tr><th>کالا</th><th>تعداد</th><th>جمع</th></tr></thead>'
                '<tbody>%s</tbody></table><p class="mve-price">جمع سبد: %s</p>') % ("".join(trs), total_text)
    if ctx["demo"]:
        form = ('<form class="mve-form" method="post" action="/order/confirmation">'
                '<label>نام<input name="customer_name" maxlength="120" required></label>'
                '<label>راه تماس<input name="customer_contact" maxlength="200" required></label>'
                '<label>یادداشت<textarea name="customer_note" maxlength="1000"></textarea></label>'
                '<button class="mve-btn primary" type="submit">ثبت درخواست سفارش</button></form>')
    else:
        items = []
        reason = ""
        if not rows:
            reason = FORM_EMPTY_MSG
        elif any(product.get("price") is None for product, _q, _a in rows):
            reason = FORM_PRICE_MSG
        else:
            for product, qty, _amount in rows:
                items.append({"item_name": product.get("name", ""),
                              "unit_price": int(product.get("price", 0)), "quantity": int(qty)})
        payload = json.dumps(items, ensure_ascii=False, separators=(",", ":"))
        enabled = bool(ctx.get("public_config")) and not reason
        state = "ready" if enabled else "disabled"
        disabled = "" if enabled else " disabled"
        message = reason or FORM_DISABLED_MSG
        form = ('<form class="mve-form" method="post" data-wb-form="order" data-wb-state="%s">'
                '<label>نام<input name="customer_name" maxlength="160" required autocomplete="name"></label>'
                '<label>تلفن<input name="customer_phone" type="tel" maxlength="40" required autocomplete="tel"></label>'
                '<label>ایمیل<input name="customer_email" type="email" maxlength="254" autocomplete="email"></label>'
                '<label>یادداشت<textarea name="customer_note" maxlength="1000"></textarea></label>'
                '<input type="hidden" name="currency" value="IRR">'
                '<input type="hidden" name="items" value="%s">'
                '<button class="mve-btn primary" type="submit"%s>ثبت درخواست سفارش</button>%s</form>') % (
                    state, esc(payload), disabled, _form_status(enabled, message))
    return ('<section class="mve-section"><h1>سبد خرید</h1><div class="mve-card">%s'
            '<p class="mve-muted">%s</p>%s</div></section>') % (body, esc(CART_PAYMENT_NOTE), form)


RENDERERS = {
    "menu": _section_menu, "hero": _section_hero, "features": _section_features,
    "text": _section_text, "image": _section_gallery, "gallery": _section_gallery,
    "cta": _section_cta, "contact": _section_contact, "footer": _section_footer,
    "products_grid": _section_products_grid, "product_detail": _section_product_detail,
    "cart": _section_cart,
}

CORPORATE_PAGES = {
    "home": {"path": "/", "sections": ["menu", "hero", "features", "text", "cta", "contact", "footer"]},
    "services": {"path": "/services", "sections": ["menu", "features", "cta", "footer"]},
    "about": {"path": "/about", "sections": ["menu", "text", "image", "cta", "footer"]},
    "contact": {"path": "/contact", "sections": ["menu", "contact", "text", "footer"]},
    "404": {"path": "/404", "sections": ["text", "cta", "footer"]},
}


def _normalize(snapshot, site_ref=None):
    snap = cs.validate_snapshot(snapshot)
    st = snap["site_type"]
    if st not in ARCHETYPES:
        raise ValueError("unsupported_archetype")
    cfg = public_form_config(snap, site_ref=site_ref)
    if cfg:
        snap["_public_config"] = cfg
    return snap


def _page_html(snap, page_id, path, component_names, extra=None, links=None, product=None):
    content = snap["content"]
    pres = snap["presentation"]
    sections_by_comp = {}
    for pg in pres.get("pages", []):
        for s in pg.get("sections", []):
            sections_by_comp.setdefault(s["component"], s)
    ctx = {
        "site_type": snap["site_type"], "content": content, "page_id": page_id,
        "path": path, "business": content.get("business", {}),
        "links": links or [], "hero_media": ((extra or {}).get("hero_media") or []),
        "media": (extra or {}).get("media", []), "product_media": (extra or {}).get("product_media", []),
        "product": product, "category_slug": (extra or {}).get("category_slug"),
        "cart_items": (extra or {}).get("cart_items", []),
        "demo": is_demo(content),
        "public_config": snap.get("_public_config"),
    }
    chunks = []
    for comp in component_names:
        if comp not in cs.COMPONENTS:
            continue
        spec = sections_by_comp.get(comp)
        if spec:
            sec = dict(spec)
        else:
            variants, _, _ = cs.COMPONENTS[comp]
            sec = {"id": "s_" + comp, "component": comp, "variant": variants[0], "options": {}}
            if comp == "contact":
                sec["options"] = {"form_mode": "none"}
        chunks.append(RENDERERS[comp](ctx, sec))
    pages = content.get("pages", {})
    meta = pages.get(page_id) if isinstance(pages.get(page_id), dict) else {}
    seo = meta.get("seo", {}) or {}
    title = seo.get("title") or meta.get("title") or content.get("business", {}).get("name", "")
    description = seo.get("description", "")
    demo = is_demo(content)
    banner = '<div class="mve-demo" role="note">این محتوا نمونه طراحی و غیرواقعی است</div>' if demo else ""
    robots = '<meta name="robots" content="noindex,nofollow">' if (demo or (extra or {}).get("noindex")) else ""
    style = tokens_css(pres.get("tokens", {}), snap["site_type"]) + CSS
    script = ""
    if any('data-wb-form="' in chunk for chunk in chunks):
        cfg = snap.get("_public_config")
        attrs = ' data-wb-site-type="%s"' % esc(snap["site_type"])
        if cfg:
            attrs = (' data-wb-api-base="%s" data-wb-publishable-key="%s" data-wb-site-slug="%s"'
                     ' data-wb-site-type="%s"') % (
                         esc(cfg["api_base"]), esc(cfg["publishable_key"]),
                         esc(cfg["site_slug"]), esc(cfg["site_type"]))
        script = '\n<script src="%s" data-wb-public-forms%s defer></script>' % (CLIENT_SRC, attrs)
    return ("<!DOCTYPE html>\n<html lang=\"fa\" dir=\"rtl\">\n<head>\n"
            "<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n"
            "%s%s<title>%s</title>\n<style>%s</style>\n</head>\n<body>\n%s\n%s%s\n</body>\n</html>") % (
                robots, '<meta name="description" content="%s">\n' % esc(description) if description else "",
                esc(title), style, banner, "".join(chunks), script)


def _corporate_links():
    return [("/", "خانه"), ("/services", "خدمات"), ("/about", "درباره"), ("/contact", "تماس")]


def render_corporate(snap):
    content = snap["content"]
    media = []
    for s in content.get("services", []):
        media.extend(s.get("media_ids", []))
    extra = {"hero_media": media[:1], "media": media}
    routes = {}
    for pid, spec in CORPORATE_PAGES.items():
        names = spec["sections"]
        if pid == "404":
            names = ["text", "cta", "footer"]
        routes[spec["path"]] = _page_html(snap, pid, spec["path"], names, extra=extra,
                                          links=_corporate_links())
    return routes


def render_catalog(snap):
    content = snap["content"]
    links = [("/", "خانه"), ("/products", "محصولات"), ("/contact", "تماس")]
    routes = {}
    home_extra = {"hero_media": []}
    routes["/"] = _page_html(snap, "home", "/", ["menu", "hero", "products_grid", "cta", "footer"],
                             extra=home_extra, links=links)
    routes["/products"] = _page_html(snap, "products", "/products",
                                     ["menu", "products_grid", "cta", "footer"], links=links)
    for c in content.get("categories", []):
        slug = c.get("slug")
        if not slug or not products_for(content, slug):
            continue
        path = "/products/" + slug
        extra = {"category_slug": slug}
        routes[path] = _page_html(snap, "products", path, ["menu", "products_grid", "cta", "footer"],
                                  extra=extra, links=links)
    for p in content.get("products", []):
        slug = p.get("slug")
        if not slug:
            continue
        path = "/products/" + slug
        extra = {"product_media": p.get("media_ids", [])}
        routes[path] = _page_html(snap, "products", path,
                                  ["menu", "product_detail", "gallery", "contact", "footer"],
                                  extra=extra, links=links, product=p)
    routes["/contact"] = _page_html(snap, "contact", "/contact", ["menu", "contact", "footer"], links=links)
    routes["/404"] = _page_html(snap, "404", "/404", ["text", "cta", "footer"], links=links)
    return routes


def render_shop(snap):
    content = snap["content"]
    links = [("/", "خانه"), ("/products", "محصولات"), ("/cart", "سبد خرید")]
    order = content.get("order_request") or {}
    cart_items = order.get("items", []) if isinstance(order, dict) else []
    routes = {}
    routes["/"] = _page_html(snap, "home", "/", ["menu", "hero", "products_grid", "cta", "footer"],
                             extra={"hero_media": []}, links=links)
    routes["/products"] = _page_html(snap, "products", "/products",
                                     ["menu", "products_grid", "footer"], links=links)
    for c in content.get("categories", []):
        slug = c.get("slug")
        if not slug or not products_for(content, slug):
            continue
        path = "/products/" + slug
        routes[path] = _page_html(snap, "products", path, ["menu", "products_grid", "footer"],
                                  extra={"category_slug": slug}, links=links)
    for p in content.get("products", []):
        slug = p.get("slug")
        if not slug:
            continue
        routes["/products/" + slug] = _page_html(snap, "products", "/products/" + slug,
                                                 ["menu", "product_detail", "gallery", "footer"],
                                                 extra={"product_media": p.get("media_ids", [])},
                                                 links=links, product=p)
    routes["/cart"] = _page_html(snap, "cart", "/cart", ["menu", "cart", "footer"],
                                 extra={"cart_items": cart_items, "noindex": True}, links=links)
    routes["/order/confirmation"] = _page_html(snap, "confirmation", "/order/confirmation",
                                               ["menu", "text", "cta", "footer"],
                                               extra={"noindex": True}, links=links)
    routes["/404"] = _page_html(snap, "404", "/404", ["text", "cta", "footer"], links=links)
    return routes


def render_site(snapshot, site_ref=None):
    """Validate the snapshot and return a dict of path -> HTML for the whole site."""
    snap = _normalize(snapshot, site_ref=site_ref)
    if snap["site_type"] == "corporate":
        return render_corporate(snap)
    if snap["site_type"] == "shop":
        return render_shop(snap)
    return render_catalog(snap)


def render_page(snapshot, path="/"):
    """Return (status, html) for one path; unknown paths return the 404 page."""
    routes = render_site(snapshot)
    if path in routes:
        return 200, routes[path]
    return 404, routes.get("/404", "")
