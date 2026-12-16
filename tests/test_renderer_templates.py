import importlib.util
import pathlib
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
RENDERER = ROOT / "website-builder/renderer"
sys.path.insert(0, str(RENDERER))
spec = importlib.util.spec_from_file_location("content_schema", RENDERER / "content_schema.py")
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)
sys.modules["content_schema"] = cs
spec2 = importlib.util.spec_from_file_location("templates", RENDERER / "templates.py")
tpl = importlib.util.module_from_spec(spec2)
spec2.loader.exec_module(tpl)


def corporate_snapshot(**over):
    snap = {
        "schema_version": 1, "site_type": "corporate",
        "content": {
            "business": {"name": "کسب‌وکار نمونه (غیرواقعی)", "tagline": "تگ‌لاین",
                         "description": "معرفی", "contact": {"phone": "021-0000"}},
            "services": [{"slug": "s1", "title": "خدمت نمونه ۱ (غیرواقعی)", "summary": "خلاصه"}],
            "pages": {"home": {"title": "خانه", "copy": {}, "seo": {"title": "عنوان خانه"}}},
        },
        "presentation": {"template_id": "corporate-v1", "template_version": 1,
                         "tokens": {"primary": "#112233"},
                         "pages": [{"id": "home", "path": "/", "sections": [
                             {"id": "s_hero", "component": "hero", "variant": "centered",
                              "options": {"show_media": False}, "content_ref": "home.hero"}]}]},
    }
    snap.update(over)
    return snap


def catalog_snapshot():
    return {
        "schema_version": 1, "site_type": "catalog",
        "content": {
            "business": {"name": "کاتالوگ نمونه (غیرواقعی)", "contact": {"email": "demo@example.invalid"}},
            "categories": [{"slug": "cat-a", "name": "دسته الف"}, {"slug": "empty-cat", "name": "خالی"}],
            "products": [
                {"slug": "p1", "name": "محصول ۱", "summary": "خلاصه", "category_id": "cat-a",
                 "price": 123000, "stock_status": "in_stock",
                 "attributes": [{"name": "جنس", "value": "نمونه"}]},
                {"slug": "p2", "name": "محصول ۲", "category_id": "cat-a", "price": None},
            ],
            "pages": {"home": {"title": "خانه", "copy": {}, "seo": {"title": "کاتالوگ"}}},
        },
        "presentation": {"template_id": "catalog-v1", "template_version": 1, "tokens": {},
                         "pages": [{"id": "home", "path": "/", "sections": [
                             {"id": "s_pg", "component": "products_grid", "variant": "grid",
                              "options": {"show_price": True}}]}]},
    }


class CorporateRendererTest(unittest.TestCase):
    def test_routes_rtl_tokens_and_content(self):
        routes = tpl.render_site(corporate_snapshot())
        for path in ("/", "/services", "/about", "/contact", "/404"):
            self.assertIn(path, routes)
            html = routes[path]
            self.assertIn('lang="fa" dir="rtl"', html)
            self.assertIn('role="note"', html)
            self.assertIn("noindex,nofollow", html)
            self.assertIn("--mve-primary:#112233", html)
            self.assertNotIn("http://", html.replace("http://www.w3.org", ""))
            self.assertNotIn("https://", html)
        home = routes["/"]
        self.assertIn("کسب‌وکار نمونه (غیرواقعی)", home)
        self.assertIn("خدمت نمونه ۱ (غیرواقعی)", home)
        self.assertIn("mve-hero centered", home)
        self.assertIn('aria-current="page"', home)
        self.assertIn('aria-current="page"', home)
        # Only real contact data, and the contact form is honestly disabled.
        self.assertIn("021-0000", routes["/contact"])
        self.assertIn("فرم تماس در این نسخه فعال نیست.", routes["/contact"])

    def test_real_content_has_no_demo_banner(self):
        snap = corporate_snapshot()
        snap["content"] = {
            "business": {"name": "شرکت واقعی", "contact": {"phone": "021-1111"}},
            "services": [], "pages": {},
        }
        html = tpl.render_site(snap)["/"]
        self.assertNotIn('role="note"', html)
        self.assertNotIn("noindex", html)
        self.assertIn("هنوز خدمتی ثبت نشده است.", html)

    def test_escaping_and_no_raw_markup(self):
        snap = corporate_snapshot()
        snap["content"]["business"]["name"] = 'شرکت "آزمون" & همکاران'
        html = tpl.render_site(snap)["/"]
        self.assertIn("شرکت &quot;آزمون&quot; &amp; همکاران", html)
        self.assertNotIn('شرکت "آزمون"', html)
        self.assertNotIn("<script", html)

    def test_unknown_path_and_unsupported_archetype(self):
        snap = corporate_snapshot()
        status, html = tpl.render_page(snap, "/nope")
        self.assertEqual(status, 404)
        self.assertIn("mve-btn", html)
        self.assertNotIn("/products", html)
        shop = {"schema_version": 1, "site_type": "shop", "content": {},
                "presentation": {"template_id": "shop-v1", "template_version": 1, "tokens": {},
                                 "pages": [{"id": "home", "path": "/", "sections": [
                                     {"id": "s", "component": "menu"}]}]}}
        with self.assertRaises(ValueError):
            tpl.render_site(shop)

    def test_invalid_snapshot_rejected_by_schema(self):
        snap = corporate_snapshot()
        snap["content"]["business"]["name"] = "<b>x</b>"
        with self.assertRaises(cs.SchemaError):
            tpl.render_site(snap)


class CatalogRendererTest(unittest.TestCase):
    def test_routes_filters_and_no_cart(self):
        routes = tpl.render_site(catalog_snapshot())
        for path in ("/", "/products", "/products/cat-a", "/products/p1", "/products/p2", "/contact", "/404"):
            self.assertIn(path, routes)
            self.assertIn('lang="fa" dir="rtl"', routes[path])
            self.assertNotIn("cart", routes[path].lower())
        # Empty categories are not rendered.
        self.assertNotIn("/products/empty-cat", routes)
        # Category chip filter is real: category page only shows its products.
        cat = routes["/products/cat-a"]
        self.assertIn("محصول ۱", cat)
        self.assertIn("محصول ۲", cat)
        # Product page has attributes, stock text, price with demo label.
        p1 = routes["/products/p1"]
        self.assertIn("جنس: نمونه", p1)
        self.assertIn("موجود", p1)
        self.assertIn("قیمت نمایشی: 123,000 تومان (غیرواقعی)", p1)
        self.assertIn("درخواست اطلاعات", p1)
        # Missing price (None) shows no price and no invented number.
        p2 = routes["/products/p2"]
        self.assertNotIn('class="mve-price"', p2)
        self.assertNotIn("تومان", p2)
        self.assertIn("وضعیت موجودی نامشخص", p2)

    def test_empty_products_and_show_price_option(self):
        snap = catalog_snapshot()
        snap["content"]["products"] = []
        routes = tpl.render_site(snap)
        self.assertNotIn("/products/cat-a", routes)
        self.assertIn("هنوز محصولی اضافه نشده است.", routes["/products"])
        snap = catalog_snapshot()
        snap["presentation"]["pages"][0]["sections"][0]["options"]["show_price"] = False
        routes = tpl.render_site(snap)
        self.assertNotIn('class="mve-price"', routes["/products"])
        self.assertIn("محصول ۱", routes["/products"])
        # The price stays in content: it is only hidden by presentation.
        self.assertEqual(snap["content"]["products"][0]["price"], 123000)

    def test_render_page_status_and_escaping(self):
        snap = catalog_snapshot()
        snap["content"]["products"][0]["name"] = 'کالای "ویژه" & خاص'
        status, html = tpl.render_page(snap, "/products/p1")
        self.assertEqual(status, 200)
        self.assertIn("کالای &quot;ویژه&quot; &amp; خاص", html)
        self.assertNotIn('کالای "ویژه"', html)


if __name__ == "__main__":
    unittest.main()
