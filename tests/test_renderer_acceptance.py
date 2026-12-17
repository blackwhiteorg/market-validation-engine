import concurrent.futures, copy, importlib.util, pathlib, sys, unittest
R = pathlib.Path(__file__).resolve().parents[1] / "website-builder/renderer"
sys.path.insert(0, str(R))
import content_schema as cs
sp = importlib.util.spec_from_file_location("templates", R / "templates.py")
tpl = importlib.util.module_from_spec(sp)
sp.loader.exec_module(tpl)
NAMES = ("آلفا", "بتا", "گاما", "دلتا")
MEDIA = ("media-a", "media-b", "media-c", "media-d")


def corp(i):
    n = NAMES[i] + " غیرواقعی"
    return {"schema_version": 1, "site_type": "corporate", "content": {
        "business": {"name": "شرکت " + n, "tagline": "معرفی", "contact": {"phone": "021-00000000"}},
        "services": [{"slug": "s1", "title": "خدمت " + n, "summary": "خلاصه", "media_ids": [MEDIA[i]]}],
        "pages": {"home": {"title": "خانه", "copy": {}, "seo": {"title": "عنوان " + n}}}},
        "presentation": {"template_id": "corporate-v1", "template_version": 1, "tokens": {"primary": "#223344"},
                         "pages": [{"id": "home", "path": "/", "sections": [
                             {"id": "s_h", "component": "hero", "variant": "centered"}]}]}}


def cat(i, demo=True):
    n = NAMES[i] + (" غیرواقعی" if demo else "")
    return {"schema_version": 1, "site_type": "catalog", "content": {
        "business": {"name": "کاتالوگ " + n, "contact": {"email": "x@example.invalid"}},
        "categories": [{"slug": "cat-a", "name": "دسته " + n}],
        "products": [{"slug": "p1", "name": "محصول " + n, "summary": "خلاصه", "category_id": "cat-a",
                      "price": 123000, "stock_status": "in_stock", "media_ids": [MEDIA[i]]}],
        "pages": {"home": {"title": "خانه", "copy": {}, "seo": {"title": "عنوان " + n}}}},
        "presentation": {"template_id": "catalog-v1", "template_version": 1, "tokens": {},
                         "pages": [{"id": "home", "path": "/", "sections": [
                             {"id": "s_p", "component": "products_grid", "variant": "grid",
                              "options": {"show_price": True}}]}]}}


SITES = [corp(0), corp(1), cat(2), cat(3)]


class Acceptance(unittest.TestCase):
    def test_registry_covers_three_archetypes_and_shop_template(self):
        info = cs.registry_info()
        self.assertEqual(set(info["templates"].values()), {"corporate", "catalog", "shop"})
        self.assertEqual(tuple(info["components"]["cart"]["site_types"]), ("shop",))
        self.assertEqual(tuple(info["components"]["products_grid"]["site_types"]), ("catalog", "shop"))
        self.assertEqual(info["components"]["cart"]["options"], {"show_payment": "false"})
        shop = cs.apply_template(SITES[0], "shop-v1")
        self.assertEqual(shop["site_type"], "shop")
        self.assertEqual(shop["content"], cs.validate_snapshot(SITES[0])["content"])
        routes = tpl.render_site(shop)
        self.assertTrue({"/", "/products", "/cart", "/order/confirmation", "/404"} <= set(routes))
        self.assertIn("noindex,nofollow", routes["/cart"])
        self.assertIn("noindex,nofollow", routes["/order/confirmation"])
        self.assertIn("سبد خرید خالی است؛ سفارش واقعی ثبت نمی‌شود.", routes["/cart"])
        self.assertIn("پرداخت آنلاین در این نسخه فعال نیست", routes["/cart"])
        self.assertNotIn("https://", routes["/cart"])
        self.assertNotIn("<script", routes["/cart"].lower())
        doc = copy.deepcopy(SITES[2])
        doc["site_type"] = "shop"
        doc["presentation"]["template_id"] = "shop-v1"
        doc["presentation"]["pages"][0]["sections"].append(
            {"id": "s_c", "component": "cart", "variant": "default", "options": {"show_payment": False}})
        self.assertEqual(cs.validate_snapshot(doc)["site_type"], "shop")
        bad = copy.deepcopy(doc)
        bad["presentation"]["pages"][0]["sections"][-1]["options"]["show_payment"] = True
        with self.assertRaises(cs.SchemaError):
            cs.validate_snapshot(bad)
        bad = copy.deepcopy(doc)
        bad["site_type"] = "corporate"
        bad["presentation"]["template_id"] = "corporate-v1"
        with self.assertRaises(cs.SchemaError):
            cs.validate_snapshot(bad)

    def test_shared_base_css_and_document_shell(self):
        for n in ("grid-template-columns:1fr", "@media (min-width:480px)", "@media (min-width:700px)",
                  "@media (min-width:900px)", "min-height:44px", ":focus-visible", "flex-wrap:wrap"):
            self.assertIn(n, tpl.CSS)
        for s in SITES:
            html = tpl.render_site(copy.deepcopy(s))["/"]
            self.assertIn('name="viewport"', html)
            self.assertIn('lang="fa" dir="rtl"', html)
            self.assertNotIn("<script", html.lower())
            self.assertNotIn("https://", html)

    def test_concurrent_multi_site_render_is_isolated(self):
        with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
            runs = list(pool.map(lambda s: tpl.render_site(copy.deepcopy(s)), SITES * 2))
        for i, routes in enumerate(runs):
            k = i % 4
            self.assertTrue({"/", "/404"} <= set(routes))
            self.assertNotEqual(routes["/"], routes["/404"])
            joined = "\n".join(routes.values())
            self.assertIn(MEDIA[k], joined)
            for j, mid in enumerate(MEDIA):
                if j != k:
                    self.assertNotIn(mid, joined)
            for html in routes.values():
                self.assertIn(NAMES[k], html)
                for j, other in enumerate(NAMES):
                    if j != k:
                        self.assertNotIn(other, html)
        self.assertEqual(runs[:4], runs[4:])
        self.assertIn("--mve-primary:#223344", runs[0]["/"])
        self.assertNotIn("#223344", runs[2]["/"])

    def test_invalid_content_rejected(self):
        for mutate in (lambda s: s["content"]["services"][0].__setitem__("media_ids", ["../x"]),
                       lambda s: s["content"]["business"].__setitem__("name", "x <script>alert(1)</script>")):
            s = copy.deepcopy(SITES[0])
            mutate(s)
            with self.assertRaises(cs.SchemaError):
                cs.validate_snapshot(s)

    def test_demo_vs_real_and_404_paths(self):
        for html in tpl.render_site(copy.deepcopy(SITES[0])).values():
            self.assertIn('role="note"', html)
            self.assertIn("noindex,nofollow", html)
        routes = tpl.render_site(cat(2, demo=False))
        for html in routes.values():
            self.assertNotIn('role="note"', html)
            self.assertNotIn("noindex,nofollow", html)
            self.assertNotIn("قیمت نمایشی", html)
        self.assertIn("123,000 تومان", routes["/products/p1"])
        for path in ("/nope", "/products/../cat-a", "/preview/demo", "/%2e%2e/x"):
            status, html = tpl.render_page(copy.deepcopy(SITES[2]), path)
            self.assertEqual(status, 404)
            self.assertNotIn("محصول گاما", html)
            self.assertIn("mve-btn", html)


if __name__ == "__main__":
    unittest.main()
