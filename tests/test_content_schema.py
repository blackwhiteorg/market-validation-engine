import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("content_schema", ROOT / "website-builder/renderer/content_schema.py")
cs = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cs)


def snap(site="corporate"):
    c = {
        "business": {"name": "کسب‌وکار", "contact": {"phone": "021-0000"}},
        "services": [{"slug": "s1", "title": "خدمت", "summary": "خلاصه"}],
        "categories": [{"slug": "c1", "name": "دسته"}],
        "products": [{"slug": "p1", "name": "محصول", "category_id": "c1", "price": None, "stock_status": "unknown"}],
        "pages": {"home": {"title": "خانه", "copy": {"hero": "سلام"}, "seo": {"title": "ت"}}},
    }
    if site == "corporate":
        secs = [{"id": "s1", "component": "menu", "variant": "simple", "options": {"show_cart": False}},
                {"id": "s2", "component": "hero", "variant": "split", "options": {"show_media": True}},
                {"id": "s3", "component": "contact", "variant": "default", "options": {"form_mode": "none"}}]
    else:
        secs = [{"id": "s1", "component": "menu"}, {"id": "s2", "component": "products_grid", "options": {"show_price": False}}]
        if site == "shop":
            secs.append({"id": "s3", "component": "cart", "options": {"show_payment": False}})
    return {"schema_version": 1, "site_type": site, "content": c,
            "presentation": {"template_id": site + "-v1", "template_version": 1,
                             "tokens": {"primary": "#0b2545"}, "pages": [{"id": "home", "path": "/", "sections": secs}]}}


class SchemaTest(unittest.TestCase):
    def bad(self, doc, code):
        with self.assertRaises(cs.SchemaError) as e:
            cs.validate_snapshot(doc)
        self.assertEqual(e.exception.code, code)

    def test_valid_and_registry(self):
        out = cs.validate_snapshot(snap())
        self.assertEqual(out["content"]["products"][0]["currency"], "IRT")
        self.assertEqual(cs.registry_info()["registry_version"], 1)
        self.assertEqual(cs.validate_snapshot(snap("shop"))["site_type"], "shop")

    def test_html_and_unknown_content_rejected(self):
        d = snap()
        d["content"]["pages"]["home"]["copy"]["hero"] = "<script>x</script>"
        self.bad(d, "invalid_copy")
        d = snap()
        d["content"]["business"]["name"] = "<b>x</b>"
        self.bad(d, "invalid_business_text")

    def test_registry_allowlist_and_options(self):
        for sec, code in [
            ({"id": "x", "component": "script"}, "unknown_component"),
            ({"id": "s2", "component": "hero", "variant": "wild"}, "unknown_variant"),
            ({"id": "s2", "component": "hero", "options": {"onclick": True}}, "unknown_option"),
            ({"id": "c", "component": "cart"}, "component_not_allowed_for_site_type"),
        ]:
            d = snap()
            d["presentation"]["pages"][0]["sections"] = [sec]
            self.bad(d, code)
        d = snap("shop")
        d["presentation"]["pages"][0]["sections"][2]["options"]["show_payment"] = True
        self.bad(d, "invalid_option")
        d = snap()
        d["presentation"]["pages"][0]["sections"][2]["options"]["form_mode"] = "post"
        self.bad(d, "invalid_option")

    def test_products_limits_paths(self):
        for field, val, code in [("price", -1, "invalid_price"), ("currency", "USD", "invalid_currency"), ("stock_status", "x", "invalid_stock_status"),
                                 ("category_id", "missing", "unknown_category")]:
            d = snap()
            d["content"]["products"][0][field] = val
            if code:
                self.bad(d, code)
            else:
                self.assertEqual(cs.validate_snapshot(d)["content"]["products"][0][field], val)
        d = snap()
        d["content"]["services"] = [{"slug": "s%d" % i} for i in range(7)]
        self.bad(d, "too_many_services")
        d = snap()
        d["content"]["products"].append({"slug": "p1", "name": "dup"})
        self.bad(d, "invalid_product_slug")
        d = snap()
        d["presentation"]["pages"][0]["path"] = "/../admin"
        self.bad(d, "invalid_page_path")

    def test_tokens_template_sections_version(self):
        d = snap()
        d["presentation"]["tokens"] = {"primary": "red"}
        self.bad(d, "invalid_token")
        d = snap()
        d["schema_version"] = 2
        self.bad(d, "unsupported_version")
        for field, val, code in [("template_id", "shop-v1", "template_site_type_mismatch"),
                                 ("template_id", "unknown-v1", "unknown_template")]:
            d = snap()
            d["presentation"][field] = val
            self.bad(d, code)
        d = snap()
        d["presentation"]["pages"][0]["sections"].append({"id": "s3", "component": "text"})
        self.bad(d, "invalid_section_id")
        legacy = snap()
        del legacy["schema_version"]
        del legacy["presentation"]
        self.assertEqual(cs.validate_snapshot(legacy)["presentation"]["template_id"], "corporate-v1")

    def test_template_swap_keeps_content(self):
        base = snap()
        before = cs.validate_snapshot(base)["content"]
        sw = cs.apply_template(base, "catalog-v1")
        self.assertEqual(sw["content"], before)
        with self.assertRaises(cs.SchemaError):
            cs.apply_template(base, "nope")


if __name__ == "__main__":
    unittest.main()
