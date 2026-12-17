"""Versioned content schema and shared component/template registry."""
import copy, re

REGISTRY_VERSION = SCHEMA_VERSION = 1
SITE_TYPES = ("corporate", "catalog", "shop")
STOCK = ("in_stock", "out_of_stock", "unknown")
SLUG = re.compile(r"^[a-z0-9-]{1,64}$")
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
MID = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
ALL = SITE_TYPES
COMPONENTS = {
    "menu": (("simple", "sticky"), {"show_cart": "bool"}, ALL),
    "hero": (("split", "centered"), {"show_media": "bool"}, ALL),
    "text": (("prose", "columns"), {}, ALL),
    "image": (("ratio", "rounded"), {}, ALL),
    "features": (("cards", "list"), {}, ("corporate", "shop")),
    "gallery": (("grid", "carousel"), {}, ALL),
    "cta": (("primary", "outline"), {}, ALL),
    "products_grid": (("grid",), {"show_price": "bool"}, ("catalog", "shop")),
    "product_detail": (("default",), {"show_price": "bool", "show_cart_action": "bool"}, ("catalog", "shop")),
    "cart": (("default",), {"show_payment": "false"}, ("shop",)),
    "contact": (("default",), {"form_mode": "none"}, ALL),
    "footer": (("simple", "compact"), {}, ALL),
}
TEMPLATES = {"corporate-v1": "corporate", "catalog-v1": "catalog", "shop-v1": "shop"}
COLORS = ("primary", "bg", "surface", "ink", "muted", "border")
DEFAULT = {"corporate": ["menu", "hero", "features", "text", "cta", "contact", "footer"],
           "catalog": ["menu", "hero", "products_grid", "cta", "footer"],
           "shop": ["menu", "hero", "products_grid", "cta", "footer"]}


class SchemaError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _req(cond, code):
    if not cond:
        raise SchemaError(code)


def _d(v, code):
    _req(isinstance(v, dict), code)
    return v


def _l(v, code):
    _req(isinstance(v, list), code)
    return v


def _t(v, n, code="invalid_text"):
    _req(type(v) is str and len(v) <= n and "<" not in v and ">" not in v
         and not any(ord(c) < 32 and c not in "\t\n" for c in v), code)
    return v.strip()


def _keys(d, allowed, code):
    _req(isinstance(d, dict) and not (set(d) - set(allowed)), code)
    return d


def _ids(v):
    _l(v, "invalid_media_ids")
    _req(len(v) <= 20 and all(isinstance(x, str) and MID.match(x) for x in v), "invalid_media_ids")
    return list(v)


def _content(c):
    _keys(c, ("business", "services", "categories", "products", "pages", "order_request"), "unknown_content_key")
    b = _keys(c.get("business", {}), ("name", "tagline", "description", "contact"), "invalid_business")
    contact = _keys(b.get("contact", {}), ("phone", "email", "address", "website"), "invalid_contact")
    for k in ("name", "tagline", "description"):
        _t(b.get(k, ""), 4000, "invalid_business_text")
    for v in contact.values():
        _t(v, 300, "invalid_contact")
    svcs = _l(c.get("services", []), "invalid_services")
    _req(len(svcs) <= 6, "too_many_services")
    services, slugs = [], set()
    for s in svcs:
        _d(s, "invalid_service")
        slug = _t(s.get("slug", ""), 64, "invalid_service")
        _req(SLUG.match(slug) and slug not in slugs, "invalid_service_slug")
        slugs.add(slug)
        _keys(s, ("id", "slug", "title", "summary", "body", "media_ids"), "unknown_service_key")
        _t(s.get("id", slug), 64)
        _t(s.get("title", ""), 120)
        _t(s.get("summary", ""), 500)
        _t(s.get("body", ""), 4000)
        _ids(s.get("media_ids", []))
        services.append(dict(s))
    cats, cslugs = [], set()
    for cat in _l(c.get("categories", []), "invalid_categories"):
        _d(cat, "invalid_category")
        slug = _t(cat.get("slug", ""), 64, "invalid_category")
        _req(SLUG.match(slug) and slug not in cslugs, "invalid_category_slug")
        cslugs.add(slug)
        _keys(cat, ("id", "slug", "name", "description"), "unknown_category_key")
        _t(cat.get("id", slug), 64)
        _t(cat.get("name", ""), 120)
        _t(cat.get("description", ""), 1000)
        cats.append(dict(cat))
    cids = {x.get("id", x["slug"]) for x in cats}
    prods, pslugs = [], set()
    for p in _l(c.get("products", []), "invalid_products"):
        _d(p, "invalid_product")
        slug = _t(p.get("slug", ""), 64, "invalid_product")
        _req(SLUG.match(slug) and slug not in pslugs, "invalid_product_slug")
        pslugs.add(slug)
        _keys(p, ("id", "slug", "name", "summary", "description", "category_id", "price", "currency",
                  "stock_status", "attributes", "media_ids"), "unknown_product_key")
        price = p.get("price")
        _req(price is None or (type(price) is int and price >= 0), "invalid_price")
        _req(p.get("currency", "IRT") == "IRT", "invalid_currency")
        _req(p.get("stock_status", "unknown") in STOCK, "invalid_stock_status")
        cid = p.get("category_id")
        _req(cid is None or cid in cids, "unknown_category")
        for a in _l(p.get("attributes", []), "invalid_attributes"):
            _d(a, "invalid_attribute")
        _t(p.get("id", slug), 64)
        for k, n in (("name", 160), ("summary", 500), ("description", 4000)):
            _t(p.get(k, ""), n)
        _ids(p.get("media_ids", []))
        prods.append(dict(p, currency="IRT", stock_status=p.get("stock_status", "unknown")))
    pages = {}
    for slug, pg in _d(c.get("pages", {}), "invalid_pages").items():
        _req(SLUG.match(slug), "invalid_page_slug")
        _keys(pg, ("title", "copy", "seo"), "unknown_page_key")
        seo = _keys(pg.get("seo", {}), ("title", "description"), "unknown_seo_key")
        _t(pg.get("title", ""), 160)
        for k, v in _d(pg.get("copy", {}), "invalid_copy").items():
            _t(k, 64, "invalid_copy")
            _t(v, 4000, "invalid_copy")
        for v in seo.values():
            _t(v, 500)
        pages[slug] = dict(pg)
    order = c.get("order_request")
    if order is not None:
        _keys(order, ("items", "customer"), "unknown_order_key")
        for it in _l(order.get("items", []), "invalid_order_items"):
            _d(it, "invalid_order_item")
            _req(type(it.get("qty")) is int and 1 <= it.get("qty") <= 999,
                 "invalid_order_qty")
        [_t(v, 500) for v in _d(order.get("customer", {}), "invalid_customer").values()]
    return {"business": dict(b, contact=contact), "services": services, "categories": cats,
            "products": prods, "pages": pages, "order_request": order}


def _options(o, spec):
    _req(not (set(o) - set(spec)), "unknown_option")
    for k, v in o.items():
        s = spec[k]
        _req((s == "bool" and type(v) is bool) or (s == "false" and v is False) or (s == "none" and v == "none"), "invalid_option")


def _presentation(p, st):
    _d(p, "invalid_presentation")
    tid = p.get("template_id")
    _req(tid in TEMPLATES, "unknown_template")
    _req(TEMPLATES[tid] == st, "template_site_type_mismatch")
    tv = p.get("template_version", 1)
    _req(type(tv) is int and tv >= 1, "invalid_template_version")
    tok = _keys(p.get("tokens", {}), COLORS, "unknown_token")
    for v in tok.values():
        _req(isinstance(v, str) and HEX.match(v), "invalid_token")
    pages, pids = [], set()
    for pg in _l(p.get("pages", []), "invalid_presentation_pages"):
        _d(pg, "invalid_presentation_page")
        pid = pg.get("id")
        _req(isinstance(pid, str) and SLUG.match(pid) and pid not in pids, "invalid_presentation_page")
        pids.add(pid)
        path = pg.get("path", "/")
        _req(isinstance(path, str) and path.startswith("/") and ".." not in path and "//" not in path,
             "invalid_page_path")
        secs, sids = [], set()
        for s in _l(pg.get("sections", []), "invalid_sections"):
            _d(s, "invalid_section")
            comp = s.get("component")
            _req(comp in COMPONENTS, "unknown_component")
            variants, spec, types = COMPONENTS[comp]
            _req(st in types, "component_not_allowed_for_site_type")
            variant = s.get("variant", variants[0])
            _req(variant in variants, "unknown_variant")
            sid = s.get("id")
            _req(isinstance(sid, str) and 0 < len(sid) <= 64 and sid not in sids, "invalid_section_id")
            sids.add(sid)
            opts = _d(s.get("options", {}), "invalid_options")
            _options(opts, spec)
            ref = s.get("content_ref")
            _req(ref is None or (isinstance(ref, str) and len(ref) <= 100 and "<" not in ref and ">" not in ref),
                 "invalid_content_ref")
            secs.append({"id": sid, "component": comp, "variant": variant, "options": dict(opts),
                         **({"content_ref": ref} if ref else {})})
        pages.append({"id": pid, "path": path, "sections": secs})
    return {"template_id": tid, "template_version": tv, "tokens": dict(tok), "pages": pages}


def _public_config(doc):
    raw = None
    for key in ("public_config", "publicConfig", "public_form_config", "publicForms", "public_forms"):
        if isinstance(doc.get(key), dict):
            raw = doc[key]
            break
    b = doc.get("build")
    if raw is None and isinstance(b, dict):
        for key in ("public_config", "publicConfig", "public_form_config", "public_forms", "publicForms"):
            if isinstance(b.get(key), dict):
                raw = b[key]
                break
        if raw is None and any(k in b for k in ("api_base", "apiBase", "publishable_key", "publishableKey", "anon_key", "anonKey")):
            raw = b
    if raw is None:
        return None
    out = {}
    aliases = {
        "api_base": ("api_base", "apiBase"),
        "publishable_key": ("publishable_key", "publishableKey", "anon_key", "anonKey",
                            "supabase_anon_key", "supabaseAnonKey"),
        "site_slug": ("site_slug", "siteSlug", "slug"),
    }
    for name, keys in aliases.items():
        for key in keys:
            val = raw.get(key)
            if isinstance(val, str) and len(val) <= 2048:
                out[name] = val.strip()
                break
    return out


def validate_snapshot(doc):
    doc = _d(doc, "invalid_snapshot")
    ver = doc.get("schema_version", 0)
    _req(type(ver) is int, "invalid_schema_version")
    _req(ver <= SCHEMA_VERSION, "unsupported_version")
    if ver < 1:
        st0 = doc.get("site_type")
        _req(st0 in SITE_TYPES, "unsupported_schema")
        doc = {"schema_version": 1, "site_type": st0, "content": doc.get("content", {}),
               "presentation": {"template_id": st0 + "-v1", "template_version": 1, "tokens": {},
                                "pages": [{"id": "home", "path": "/", "sections": [
                                    {"id": "s_" + c, "component": c, "variant": COMPONENTS[c][0][0], "options": {}}
                                    for c in DEFAULT[st0]]}]}}
    st = doc.get("site_type")
    _req(st in SITE_TYPES, "invalid_site_type")
    snap = {"schema_version": SCHEMA_VERSION, "site_type": st,
            "content": _content(copy.deepcopy(doc.get("content"))),
            "presentation": _presentation(copy.deepcopy(doc.get("presentation")), st)}
    cfg = _public_config(doc)
    if cfg:
        snap["public_config"] = cfg
    return snap


def apply_template(snapshot, new_tid):
    snap = validate_snapshot(snapshot)
    _req(new_tid in TEMPLATES, "unknown_template")
    st = TEMPLATES[new_tid]
    secs = []
    for c in DEFAULT[st]:
        if st not in COMPONENTS[c][2]:
            continue
        opts = {"form_mode": "none"} if c == "contact" else ({"show_payment": False} if c == "cart" else {})
        secs.append({"id": "s_" + c, "component": c, "variant": COMPONENTS[c][0][0], "options": opts})
    out = copy.deepcopy(snap)
    out["site_type"] = st
    out["presentation"] = {"template_id": new_tid, "template_version": 1,
                           "tokens": dict(snap["presentation"]["tokens"]),
                           "pages": [{"id": "home", "path": "/", "sections": secs}]}
    return validate_snapshot(out)


def registry_info():
    return {"registry_version": REGISTRY_VERSION, "templates": dict(TEMPLATES),
            "components": {k: {"variants": v[0], "options": v[1], "site_types": v[2]} for k, v in COMPONENTS.items()}}
