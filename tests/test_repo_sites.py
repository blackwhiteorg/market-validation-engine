import copy, pathlib, sys, tempfile, unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "website-builder/renderer"))
import site_store as ss


def snapshot(kind):
    content = {"business": {"name": kind + " نمونه غیرواقعی"}, "pages": {"home": {"title": "خانه", "copy": {}}}}
    if kind in ("catalog", "shop"):
        content["categories"] = [{"slug": "cat-a", "name": "دسته"}]
        content["products"] = [{"slug": "p1", "name": "محصول غیرواقعی", "category_id": "cat-a",
                                "price": 1000, "stock_status": "in_stock"}]
    return {"schema_version": 1, "site_type": kind, "content": content,
            "presentation": {"template_id": kind + "-v1", "template_version": 1, "tokens": {},
                             "pages": [{"id": "home", "path": "/", "sections": []}]}}


def read_tree(path):
    return {p.relative_to(path).as_posix(): p.read_bytes() for p in path.rglob("*") if p.is_file()}


class RepoSitesTest(unittest.TestCase):
    def test_three_archetypes_relative_links_and_demo(self):
        expected = {"corporate": {"index.html", "services/index.html", "about/index.html", "contact/index.html", "404.html"},
                    "catalog": {"index.html", "products/index.html", "products/cat-a/index.html", "products/p1/index.html", "contact/index.html", "404.html"},
                    "shop": {"index.html", "products/index.html", "products/cat-a/index.html", "products/p1/index.html", "cart/index.html", "order/confirmation/index.html", "404.html"}}
        for kind in ("corporate", "catalog", "shop"):
            files = ss.render_site_files(snapshot(kind), "demo-" + kind)
            self.assertEqual(set(files), expected[kind])
            joined = "\n".join(files.values())
            self.assertNotIn("https://", joined)
            self.assertNotIn('href="/', joined)
            self.assertIn('role="note"', files["index.html"])
            self.assertIn("noindex,nofollow", files["index.html"])
            ss.assert_public_files(files)
        nested = ss.render_site_files(snapshot("catalog"), "demo-catalog")["products/p1/index.html"]
        self.assertIn('href="../index.html"', nested)
        self.assertIn('href="../../contact/index.html"', nested)

    def test_write_site_isolated_and_ref_validated(self):
        with tempfile.TemporaryDirectory() as tmp:
            a = ss.write_site(tmp, "site-a", snapshot("corporate"))
            ss.write_site(tmp, "site-b", snapshot("catalog"))
            self.assertEqual(a["path"], "sites/site-a/")
            root = pathlib.Path(tmp)
            a_before, b_before = read_tree(root / "site-a"), read_tree(root / "site-b")
            changed = copy.deepcopy(snapshot("corporate"))
            changed["content"]["business"]["name"] = "نام تازه غیرواقعی"
            ss.write_site(tmp, "site-a", changed)
            a_after = read_tree(root / "site-a")
            self.assertEqual(set(a_after), set(a_before))
            self.assertNotEqual(a_after["index.html"], a_before["index.html"])
            self.assertEqual(read_tree(root / "site-b"), b_before)
            self.assertFalse(list(root.glob(".staging-*")))
            for bad in ("../x", "Site-A", "a/b", "", "site_a", "a" * 64, None):
                with self.assertRaises(ss.SiteStoreError):
                    ss.validate_site_ref(bad)
            self.assertIsNone(ss.route_to_file("/../secret"))
            self.assertIsNone(ss.route_to_file("/products/a b"))
            self.assertEqual(ss.route_to_file("/cart"), "cart/index.html")
            self.assertEqual(ss.route_to_file("/404"), "404.html")

    def test_private_data_refused(self):
        bad = [("name", "x a@b.co غیرواقعی"), ("tagline", "تماس 09121234567"),
               ("description", "token=abc123"), ("contact", {"email": "owner@example.test"})]
        for key, value in bad:
            snap = snapshot("corporate")
            snap["content"]["business"][key] = value
            with self.assertRaises(ss.SiteStoreError):
                ss.render_site_files(snap, "site-a")
        snap = snapshot("corporate")
        snap["content"]["order_request"] = {"items": [{"product_id": "p1", "qty": 1}], "customer": {}}
        with self.assertRaises(ss.SiteStoreError):
            ss.render_site_files(snap, "site-a")
        with self.assertRaises(ss.SiteStoreError):
            ss.assert_public_files({"index.html": "<p>ghp_" + "a" * 24 + "</p>"})
        with tempfile.TemporaryDirectory() as tmp:
            with self.assertRaises(ss.SiteStoreError):
                ss.write_site(tmp, "../escape", snapshot("corporate"))
            self.assertFalse((pathlib.Path(tmp).parent / "escape").exists())

    def test_public_path_url_and_samples(self):
        self.assertEqual(ss.public_site_path("demo-shop"), "sites/demo-shop/")
        self.assertEqual(ss.public_site_url("demo-shop"),
                         "https://blackwhiteorg.github.io/market-validation-engine/sites/demo-shop/")
        self.assertEqual(ss.public_site_url("a", origin="https://x.test/", base_path="/b/"), "https://x.test/b/sites/a/")
        for ref in ("demo-corporate", "demo-catalog", "demo-shop"):
            html = (ROOT / "sites" / ref / "index.html").read_text(encoding="utf-8")
            ss.assert_public_files({ref: html})
            self.assertIn('lang="fa" dir="rtl"', html)
            self.assertIn("غیرواقعی", html)
            self.assertIn("noindex,nofollow", html)
            self.assertNotIn("https://", html)
        workflow = (ROOT / ".github/workflows/publish-sites.yml").read_text(encoding="utf-8")
        for needle in ("sites/**", "gh-pages", "cp -R sites/. /tmp/gh-pages/sites/", "git push origin HEAD:gh-pages", "contents: write"):
            self.assertIn(needle, workflow)

