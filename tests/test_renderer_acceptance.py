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


def shop(i, demo=True):
    n = NAMES[i] + (" غیرواقعی" if demo else "")
    return {"schema_version": 1, "site_type": "shop", "content": {
        "business": {"name": "فروشگاه " + n, "tagline": "فروشگاه آزمایشی", "contact": {"phone": "021-00000000"}},
        "categories": [{"slug": "cat-shop", "name": "دسته فروشگاهی " + n}],
        "products": [
            {"slug": "p-shop", "name": "محصول فروشگاهی " + n, "summary": "خلاصه", "category_id": "cat-shop",
             "price": 456000, "stock_status": "in_stock", "media_ids": [MEDIA[i]]},
            {"slug": "p-out", "name": "محصول ناموجود " + n, "summary": "خلاصه", "category_id": "cat-shop",
             "price": None, "stock_status": "out_of_stock"}],
        "order_request": {"items": [{"product_id": "p-shop", "qty": 2}], "customer": {}},
        "pages": {"home": {"title": "خانه", "copy": {}, "seo": {"title": "فروشگاه " + n}}}},
        "presentation": {"template_id": "shop-v1", "template_version": 1, "tokens": {"primary": "#8f2d56"},
                         "pages": [{"id": "home", "path": "/", "sections": [
                             {"id": "s_m", "component": "menu", "variant": "simple", "options": {"show_cart": True}},
                             {"id": "s_pg", "component": "products_grid", "variant": "grid", "options": {"show_price": True}},
                             {"id": "s_pd", "component": "product_detail", "variant": "default",
                              "options": {"show_price": True, "show_cart_action": True}},
                             {"id": "s_c", "component": "cart", "variant": "default",
                              "options": {"show_payment": False}}]}]}}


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

    def test_shop_archetype_html_isolation_and_no_payment(self):
        sh = shop(1)
        routes = tpl.render_site(copy.deepcopy(sh))
        self.assertTrue({"/", "/products", "/products/cat-shop", "/products/p-shop", "/products/p-out",
                         "/cart", "/order/confirmation", "/404"} <= set(routes))
        for html in routes.values():
            self.assertIn('lang="fa" dir="rtl"', html)
            self.assertNotIn("<script", html.lower())
            self.assertNotIn("https://", html)
        self.assertIn("محصول فروشگاهی بتا غیرواقعی", routes["/products"])
        self.assertIn("دسته فروشگاهی بتا غیرواقعی", routes["/products/cat-shop"])
        self.assertIn('href="/cart?add=p-shop"', routes["/products/p-shop"])
        self.assertIn("قیمت نمایشی: 456,000 تومان (غیرواقعی)", routes["/products/p-shop"])
        self.assertIn("موجود", routes["/products/p-shop"])
        self.assertIn("ناموجود", routes["/products/p-out"])
        self.assertNotIn('class="mve-price"', routes["/products/p-out"])
        cart = routes["/cart"]
        self.assertIn("noindex,nofollow", cart)
        self.assertIn("noindex,nofollow", routes["/order/confirmation"])
        self.assertIn("پرداخت آنلاین در این نسخه فعال نیست", cart)
        self.assertIn("قیمت نمایشی: 912,000 تومان (غیرواقعی)", cart)
        for bad in ("زرین‌پال", "zarinpal", "stripe", "payment_url", "درگاه پرداخت"):
            self.assertNotIn(bad, cart.lower())

        bad_doc = copy.deepcopy(sh)
        bad_doc["presentation"]["pages"][0]["sections"][-1]["options"]["show_payment"] = True
        with self.assertRaises(cs.SchemaError):
            cs.validate_snapshot(bad_doc)
        shop_from_catalog = cs.apply_template(cat(2), "shop-v1")
        shop_from_catalog["presentation"]["pages"][0]["sections"].append(
            {"id": "s_c", "component": "cart", "variant": "default", "options": {"show_payment": False}})
        shop_from_catalog = cs.validate_snapshot(shop_from_catalog)
        cart_sec = [s for s in shop_from_catalog["presentation"]["pages"][0]["sections"] if s["component"] == "cart"]
        self.assertEqual(cart_sec[0]["options"], {"show_payment": False})
        self.assertIn("پرداخت آنلاین در این نسخه فعال نیست", tpl.render_site(shop_from_catalog)["/cart"])

        for path in ("/nope", "/products/../cat-shop", "/%2e%2e/x", "/preview/demo"):
            status, html = tpl.render_page(copy.deepcopy(sh), path)
            self.assertEqual(status, 404)
            self.assertNotIn("محصول فروشگاهی بتا", html)
            self.assertNotIn("456,000", html)

        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
            runs = list(pool.map(lambda s: tpl.render_site(copy.deepcopy(s)), (corp(0), cat(2), shop(1)) * 2))
        self.assertEqual(runs[:3], runs[3:])
        expected = [("آلفا", "media-a", None), ("گاما", "media-c", "123,000"), ("بتا", "media-b", "456,000")]
        for i, site_routes in enumerate(runs):
            k = i % 3
            joined = "\n".join(site_routes.values())
            self.assertIn(expected[k][0], joined)
            self.assertIn(expected[k][1], joined)
            if expected[k][2]:
                self.assertIn(expected[k][2], joined)
            for j, (name, media, price) in enumerate(expected):
                if j == k:
                    continue
                self.assertNotIn(name, joined)
                self.assertNotIn(media, joined)
                if price:
                    self.assertNotIn(price, joined)


if __name__ == "__main__":
    unittest.main()
