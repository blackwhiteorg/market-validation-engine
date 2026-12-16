import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("site_export", ROOT / "website-builder/export/site_export.py")
ex = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ex)
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 60


def repo():
    a, b = "site-a", "site-b"
    return {
        "sites": [{"id": a, "site_id": a, "site_type": "shop", "name": "A", "public_slug": "a", "status": "published"},
                  {"id": b, "site_id": b, "site_type": "corporate", "name": "B", "public_slug": "b"}],
        "settings": [{"site_id": a, "settings_json": {"brand": "A", "smtp_password": "x", "api_key": "k", "nested": {"token": "t", "ok": 1}}},
                     {"site_id": b, "settings_json": {"brand": "B", "secret": "b"}}],
        "pages": [{"site_id": a, "id": "p1", "slug": "home", "title": "A home", "content_json": {"blocks": [], "media_ids": ["m1"]}, "version": 1},
                  {"site_id": b, "id": "p2", "slug": "home", "title": "B home", "content_json": {"media_ids": []}}],
        "modules": [], "releases": [], "domains": [],
        "categories": [{"site_id": a, "id": "c1", "slug": "cat", "name": "Cat"}, {"site_id": b, "id": "c2", "slug": "cat"}],
        "products": [{"site_id": a, "id": "pr1", "category_id": "c1", "slug": "p", "title": "P", "data_json": {"token": "no"}},
                     {"site_id": b, "id": "pr2", "category_id": "c2", "slug": "p"}],
        "orders": [{"site_id": a, "id": "o1", "customer": {"name": "x"}}],
        "order_items": [{"site_id": a, "id": "oi1", "order_id": "o1", "product_id": "pr1"}],
        "media": [{"site_id": a, "media_id": "m1", "original_name": "../../a.png", "mime_type": "image/png", "width": 2, "height": 2, "data": PNG},
                  {"site_id": b, "media_id": "m2", "original_name": "b.png", "mime_type": "image/png", "data": b"secret-b-media"}],
    }


class ExportTest(unittest.TestCase):
    def test_full_site_scope_and_tenant_isolation(self):
        pkg = ex.export_site(repo(), "site-a", now="2026-01-01T00:00:00Z", package_id="p-1")
        files = pkg["files"]
        m = pkg["manifest"]
        self.assertEqual(m["format"], "mve.site-package")
        self.assertEqual(m["schema_version"], {"major": 1, "minor": 0})
        self.assertEqual(m["site"]["site_id"], "site-a")
        self.assertEqual(m["counts"]["pages"], 1)
        self.assertEqual(m["counts"]["products"], 1)
        self.assertEqual(m["counts"]["orders"], 1)
        self.assertEqual(m["counts"]["media"], 1)
        self.assertEqual(m["counts"]["media_bytes"], len(PNG))
        blob = b"".join(files.values()).decode("utf-8", errors="ignore")
        for leak in ("B home", "b.png", "site-b", "secret-b-media", "B home", '"brand":"B"'):
            self.assertNotIn(leak, blob)
        for secret in ("smtp_password", "api_key", "x", "token"):
            self.assertNotIn('"%s"' % secret, files["data/settings.json"].decode())
        self.assertEqual(json.loads(files["data/settings.json"])["nested"], {"ok": 1})
        media_meta = json.loads(files["media/media.json"])
        self.assertEqual(media_meta[0]["original_name"], "a.png")
        self.assertEqual(media_meta[0]["sha256"], ex.sha(PNG))
        self.assertIn("media/m1/%s.png" % ex.sha(PNG), files)

    def test_checksum_and_manifest_tamper_detected(self):
        pkg = ex.export_site(repo(), "site-a")
        self.assertTrue(ex.verify_package(pkg))
        pkg["files"]["data/site.json"] += b" "
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-CHECKSUM")
        pkg = ex.export_site(repo(), "site-a")
        pkg["manifest"]["site"]["name"] = "hacked"
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-MANIFEST")

    def test_repeatable_hashes_and_version_checks(self):
        a = ex.export_site(repo(), "site-a", now="2026-01-01T00:00:00Z", package_id="one")
        b = ex.export_site(repo(), "site-a", now="2026-01-02T00:00:00Z", package_id="two")
        self.assertEqual(a["manifest"]["files"], b["manifest"]["files"])
        self.assertEqual([f["sha256"] for f in a["manifest"]["files"]], [f["sha256"] for f in b["manifest"]["files"]])
        self.assertNotEqual(a["manifest"]["manifest_sha256"], b["manifest"]["manifest_sha256"])
        pkg = ex.export_site(repo(), "site-a")
        pkg["manifest"]["schema_version"] = {"major": 2, "minor": 0}
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-VERSION")
        pkg = ex.export_site(repo(), "site-a")
        pkg["manifest"]["schema_version"] = {"major": 1, "minor": 1}
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-VERSION")

    def test_scope_media_errors_and_secret_redaction(self):
        r = repo()
        r["pages"][0]["content_json"]["media_ids"] = ["m2"]
        with self.assertRaises(ex.ExportError) as e:
            ex.export_site(r, "site-a")
        self.assertEqual(e.exception.code, "E-SCOPE")
        r = repo()
        r["products"][0]["category_id"] = "missing"
        with self.assertRaises(ex.ExportError) as e:
            ex.export_site(r, "site-a")
        self.assertEqual(e.exception.code, "E-SCOPE")
        pkg = ex.export_site(repo(), "site-a")
        pkg["files"]["media/m1/%s.png" % ex.sha(PNG)] = b"changed"
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-CHECKSUM")
        r = repo()
        r["media"][0]["data"] = b"other"
        pkg = ex.export_site(r, "site-a")
        path = next(p for p in pkg["files"] if p.startswith("media/m1/"))
        pkg["files"][path] = b"injected"
        with self.assertRaises(ex.ExportError) as e:
            ex.verify_package(pkg)
        self.assertEqual(e.exception.code, "E-CHECKSUM")
        with self.assertRaises(ex.ExportError) as e:
            ex.export_site(repo(), "site-x")
        self.assertEqual(e.exception.code, "E-SCOPE")


if __name__ == "__main__":
    unittest.main()
