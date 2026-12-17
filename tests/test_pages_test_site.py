import importlib.util
import json
import pathlib
import tempfile
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "website-builder/scripts/render_pages_test_site.py"


def load_script():
    spec = importlib.util.spec_from_file_location("render_pages_test_site", SCRIPT)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class PagesTestSiteTest(unittest.TestCase):
    def test_builds_demo_only_static_site_with_guards(self):
        mod = load_script()
        with tempfile.TemporaryDirectory() as tmp:
            manifest = mod.build(tmp)
            out = pathlib.Path(tmp)
            self.assertEqual(sorted(manifest["routes"]), sorted(mod.ROUTE_FILES.values()))
            self.assertTrue(manifest["demo"])
            for rel in mod.ROUTE_FILES.values():
                html = (out / rel).read_text(encoding="utf-8")
                self.assertIn('role="note"', html)
                self.assertIn('content="noindex,nofollow"', html)
                self.assertIn("غیرواقعی", html)
                self.assertNotRegex(html, r"[\w.+-]+@[\w-]+\.[\w.-]+")
            self.assertTrue((out / "404.html").exists())
            self.assertFalse((out / "CNAME").exists())
            saved = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(saved["routes"], manifest["routes"])
            self.assertEqual(saved["robots"], "noindex,nofollow")

    def test_unknown_route_gets_noindex_404(self):
        mod = load_script()
        status, html = mod.tpl.render_page(mod.cs.validate_snapshot(mod.demo_snapshot()), "/missing")
        self.assertEqual(status, 404)
        self.assertIn('content="noindex,nofollow"', html)
        self.assertIn('role="note"', html)


if __name__ == "__main__":
    unittest.main()
