import base64, copy, importlib.util, json, pathlib, sys, unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
R = ROOT / "website-builder/renderer"
sys.path.insert(0, str(R))
import content_schema as cs
import site_store as ss
sp = importlib.util.spec_from_file_location("templates", R / "templates.py")
tpl = importlib.util.module_from_spec(sp)
sp.loader.exec_module(tpl)

CFG = {
    "api_base": "https://demo.supabase.co/functions/v1/website-builder-api",
    "publishable_key": "sb_publishable_demo_key_1234",
    "site_slug": "my-site",
}
MASK = "این محتوا نمونه طراحی و غیرواقعی است"


def snapshot(kind, demo=False, config=None):
    mark = " (غیرواقعی)" if demo else ""
    content = {"business": {"name": "کسب‌وکار" + mark, "contact": {"phone": "021-1111"}},
               "pages": {"home": {"title": "خانه", "copy": {}}}}
    if kind in ("catalog", "shop"):
        content["categories"] = [{"slug": "cat-a", "name": "دسته" + mark}]
        content["products"] = [{"slug": "p1", "name": "کالا" + mark, "category_id": "cat-a",
                                "price": 100000, "stock_status": "in_stock"}]
    if kind == "shop":
        content["order_request"] = {"items": [{"product_id": "p1", "qty": 2}], "customer": {}}
    snap = {"schema_version": 1, "site_type": kind, "content": content,
            "presentation": {"template_id": kind + "-v1", "template_version": 1, "tokens": {},
                             "pages": [{"id": "home", "path": "/", "sections": []}]}}
    if config is not None:
        snap["public_config"] = config
    return snap


class PublicFormsTest(unittest.TestCase):
    def test_lead_form_wired_for_corporate_and_catalog(self):
        for kind in ("corporate", "catalog"):
            routes = tpl.render_site(snapshot(kind, config=CFG))
            contact = routes["/contact"]
            self.assertIn('data-wb-form="lead"', contact)
            self.assertIn('data-wb-state="ready"', contact)
            self.assertIn('name="message"', contact)
            self.assertIn('name="phone"', contact)
            self.assertIn('name="email"', contact)
            self.assertIn('src="/assets/public-form-client.js"', contact)
            self.assertIn("data-wb-public-forms", contact)
            self.assertIn('data-wb-api-base="https://demo.supabase.co/functions/v1/website-builder-api"', contact)
            self.assertIn('data-wb-publishable-key="sb_publishable_demo_key_1234"', contact)
            self.assertIn('data-wb-site-slug="my-site"', contact)
            self.assertIn('data-wb-site-type="%s"' % kind, contact)
            self.assertIn('data-wb-status', contact)
            self.assertNotIn(" disabled", contact.split('data-wb-state="ready"', 1)[1].split("</form>", 1)[0])

    def test_no_config_disables_submit_with_persian_message(self):
        for kind in ("corporate", "catalog"):
            contact = tpl.render_site(snapshot(kind))["/contact"]
            self.assertIn('data-wb-form="lead"', contact)
            self.assertIn('data-wb-state="disabled"', contact)
            self.assertIn(" disabled>ارسال پیام", contact)
            self.assertIn("ارسال فرم فعال نیست", contact)
            self.assertNotIn("https://", contact)
            self.assertNotIn("data-wb-api-base", contact)

    def test_shop_order_form_replaces_fixed_post_and_builds_items(self):
        routes = tpl.render_site(snapshot("shop", config=CFG))
        cart = routes["/cart"]
        self.assertIn('data-wb-form="order"', cart)
        self.assertIn('data-wb-state="ready"', cart)
        self.assertNotIn("action=\"/order/confirmation\"", cart)
        self.assertIn('name="customer_name"', cart)
        self.assertIn('name="customer_phone"', cart)
        self.assertIn('name="customer_email"', cart)
        self.assertIn('name="currency" value="IRR"', cart)
        self.assertIn('data-wb-site-type="shop"', cart)
        self.assertIn("&quot;item_name&quot;:&quot;کالا&quot;", cart)
        self.assertIn("&quot;unit_price&quot;:100000", cart)
        self.assertIn("&quot;quantity&quot;:2", cart)
        self.assertIn("src=\"/assets/public-form-client.js\"", cart)
        nocfg = tpl.render_site(snapshot("shop"))["/cart"]
        self.assertIn('data-wb-state="disabled"', nocfg)
        self.assertIn(" disabled>ثبت درخواست سفارش", nocfg)
        self.assertIn("ارسال فرم فعال نیست", nocfg)

    def test_demo_sites_keep_no_form_and_no_script(self):
        for kind in ("corporate", "catalog", "shop"):
            routes = tpl.render_site(snapshot(kind, demo=True, config=CFG))
            joined = "\n".join(routes.values())
            self.assertNotIn('data-wb-form="', joined)
            self.assertNotIn("data-wb-public-forms", joined)
            self.assertNotIn("public-form-client.js", joined)
            self.assertIn(MASK, routes["/"])
            if kind != "shop":
                self.assertIn("فرم تماس در این نسخه فعال نیست.", routes["/contact"])
            self.assertIn("noindex,nofollow", routes["/"])
        files = ss.render_site_files(snapshot("corporate", demo=True), "demo-corporate")
        self.assertEqual(set(files), {"index.html", "services/index.html", "about/index.html",
                                      "contact/index.html", "404.html"})
        self.assertNotIn("https://", "\n".join(files.values()))

    def test_site_store_adds_client_asset_with_relative_src(self):
        snap = snapshot("catalog", config=CFG)
        files = ss.render_site_files(snap, "site-a")
        self.assertIn("assets/public-form-client.js", files)
        self.assertIn("public-form-client.js", files["contact/index.html"])
        self.assertIn('src="../assets/public-form-client.js"', files["contact/index.html"])
        nested = files["products/p1/index.html"]
        self.assertIn('src="../../assets/public-form-client.js"', nested)
        self.assertIn('data-wb-form="lead"', nested)
        ss.assert_public_files(files)
        demo_snap = snapshot("shop", demo=True)
        demo_snap["content"].pop("order_request")
        demo = ss.render_site_files(demo_snap, "demo-shop")
        self.assertNotIn("assets/public-form-client.js", demo)
        self.assertNotIn('data-wb-form="', "\n".join(demo.values()))

    def test_build_config_aliases_and_site_ref_fallback(self):
        snap = snapshot("corporate")
        snap["build"] = {"apiBase": CFG["api_base"], "publishableKey": CFG["publishable_key"]}
        files = ss.render_site_files(snap, "site-from-ref")
        contact = files["contact/index.html"]
        self.assertIn('data-wb-site-slug="site-from-ref"', contact)
        self.assertIn('data-wb-state="ready"', contact)

    def test_unsafe_config_is_disabled_and_never_emitted(self):
        role_jwt = "x." + base64.urlsafe_b64encode(json.dumps({"role": "service_role"}).encode()).decode().rstrip("=") + ".y"
        bads = [
            {"publishable_key": "sb_secret_abcdefgh1234"},
            {"publishable_key": role_jwt},
            {"api_base": "http://demo.supabase.co/functions/v1/website-builder-api"},
            {"api_base": "https://demo.supabase.co/functions/v1/website-builder-api?x=1"},
            {"api_base": "https://demo.supabase.co/other"},
            {"site_slug": "Bad Slug"},
        ]
        for patch in bads:
            cfg = dict(CFG, **patch)
            text = tpl.render_site(snapshot("corporate", config=cfg))["/contact"]
            self.assertIn('data-wb-state="disabled"', text)
            self.assertIn(" disabled>ارسال پیام", text)
            self.assertIn("ارسال فرم فعال نیست", text)
            self.assertNotIn(cfg["publishable_key"], text)
            self.assertNotIn("data-wb-api-base", text)

    def test_form_fields_and_status_match_public_client_contract(self):
        lead = tpl.render_site(snapshot("corporate", config=CFG))["/contact"]
        for name in ("name", "phone", "email", "message", "source"):
            self.assertIn('name="%s"' % name, lead)
        order = tpl.render_site(snapshot("shop", config=CFG))["/cart"]
        for name in ("customer_name", "customer_phone", "customer_email", "customer_note", "currency", "items"):
            self.assertIn('name="%s"' % name, order)
        self.assertIn('role="status"', lead)
        self.assertIn('dir="rtl"', lead)
        self.assertNotIn("service_role", lead + order)
        self.assertNotIn("sb_secret_", lead + order)


if __name__ == "__main__":
    unittest.main()
