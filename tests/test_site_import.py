import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("site_import", ROOT / "website-builder/export/site_import.py")
im = importlib.util.module_from_spec(spec)
spec.loader.exec_module(im)
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 50
sha = im.sha


def make_package(sid="site-a", extra_tenant=False, secret=False):
    site = {"site_id": sid, "site_type": "shop", "name": "A", "public_slug": "a", "status": "published"}
    rows = {
        "pages": [{"site_id": sid, "id": "p1", "slug": "home", "title": "Home", "content_json": {"media_ids": ["m1"]}, "version": 1}],
        "modules": [], "releases": [], "domains": [],
        "categories": [{"site_id": sid, "id": "c1", "slug": "cat", "name": "Cat"}],
        "products": [{"site_id": sid, "id": "pr1", "category_id": "c1", "media_id": "m1", "slug": "p", "title": "P"}],
        "orders": [{"site_id": sid, "id": "o1"}],
        "order_items": [{"site_id": sid, "id": "oi1", "order_id": "o1", "product_id": "pr1"}],
    }
    settings = {"brand": "A", "smtp_password": "x"} if secret else {"brand": "A"}
    if extra_tenant:
        rows["pages"].append({"site_id": "site-b", "id": "pb", "slug": "b", "title": "B"})
    files = {
        "data/site.json": im.canon(site),
        "data/settings.json": im.canon(settings),
        "media/media.json": im.canon([{"media_id": "m1", "original_name": "a.png", "mime_type": "image/png",
                                       "size_bytes": len(PNG), "sha256": sha(PNG), "width": 2, "height": 2}]),
        "media/m1/%s.png" % sha(PNG): PNG,
    }
    for name, rws in rows.items():
        files["data/%s.ndjson" % name] = ("\n".join(im.canon(r).decode() for r in rws) + ("\n" if rws else "")).encode()
    listing = [{"path": p, "sha256": sha(files[p]), "bytes": len(files[p])} for p in sorted(files)]
    manifest = {
        "format": "mve.site-package", "schema_version": {"major": 1, "minor": 0},
        "package_id": "pkg-1", "exported_at": "2026-01-01T00:00:00Z",
        "generator": {"name": "fixture", "version": "1.0.0"}, "site": site,
        "scope": {"entities": ["site", "settings"] + [n for n, r in rows.items() if r]},
        "counts": {"site": 1}, "files": listing, "media": {"manifest": "media/media.json", "count": 1},
    }
    manifest["manifest_sha256"] = sha(im.canon(manifest))
    return {"manifest": manifest, "files": files}


def reexport(store, sid):
    site = store["sites"][sid]
    out = {
        "data/site.json": im.canon({k: v for k, v in site["site"].items() if k != "id"}),
        "data/settings.json": im.canon(site["settings"]["settings_json"]),
        "media/media.json": im.canon([{k: v for k, v in m.items() if k != "storage_key"}
                                      for _, m in sorted(store["media"][sid + ":meta"].items())]),
    }
    for p in store["media"][sid]:
        out["media/%s/%s.png" % (p, store["media"][sid + ":meta"][p]["sha256"])] = store["media"][sid][p]
    for name in ("pages", "modules", "categories", "products", "orders", "order_items", "releases", "domains"):
        rows = site.get(name, [])
        out["data/%s.ndjson" % name] = ("\n".join(im.canon(r).decode() for r in rows) + ("\n" if rows else "")).encode()
    return {p: sha(b) for p, b in sorted(out.items())}


class ImportTest(unittest.TestCase):
    def test_round_trip_same_site_preserves_checksums(self):
        pkg = make_package()
        store = {}
        rep = im.import_package(pkg, store, "site-a", now="2026-01-02T00:00:00Z")["report"]
        self.assertFalse(rep["regenerated_ids"])
        self.assertEqual(rep["counts"]["pages"], 1)
        self.assertEqual(rep["counts"]["media"], 1)
        self.assertEqual(store["media"]["site-a"]["m1"], PNG)
        self.assertNotIn("brand", json.dumps(rep))
        original = {f["path"]: f["sha256"] for f in pkg["manifest"]["files"]}
        again = reexport(store, "site-a")
        for path in ("data/site.json", "data/pages.ndjson", "media/media.json"):
            self.assertEqual(original[path], again[path], path)
        self.assertEqual(again["media/m1/%s.png" % sha(PNG)], sha(PNG))

    def test_regenerate_ids_remaps_refs_in_new_tenant(self):
        store = {}
        rep = im.import_package(make_package(), store, "site-dest")["report"]
        self.assertTrue(rep["regenerated_ids"])
        self.assertEqual(set(rep["id_map"]), {"p1", "c1", "pr1", "o1", "oi1", "m1"})
        st = store["sites"]["site-dest"]
        page, prod, item = st["pages"][0], st["products"][0], st["order_items"][0]
        nm = rep["id_map"]["m1"]
        self.assertEqual((page["site_id"], page["id"]), ("site-dest", rep["id_map"]["p1"]))
        self.assertEqual(page["content_json"]["media_ids"], [nm])
        self.assertEqual((prod["category_id"], prod["media_id"]), (rep["id_map"]["c1"], nm))
        self.assertEqual((item["order_id"], item["product_id"]), (rep["id_map"]["o1"], rep["id_map"]["pr1"]))
        self.assertEqual(list(store["media"]["site-dest"]), [nm])
        self.assertNotIn("site-a", json.dumps(st))
        self.assertTrue(store["media"]["site-dest:meta"][nm]["storage_key"].startswith("tenant/site-dest/media/"))

    def test_tampered_and_scope_rejections(self):
        cases = []
        pkg = make_package()
        pkg["files"]["data/pages.ndjson"] += b" "
        cases.append((pkg, "site-a", "E-CHECKSUM"))
        pkg = make_package()
        pkg["manifest"]["schema_version"] = {"major": 1, "minor": 1}
        cases.append((pkg, "site-a", "E-VERSION"))
        cases.append((make_package(extra_tenant=True), "site-a", "E-SCOPE"))
        pkg = make_package()
        pkg["files"]["media/m1/%s.png" % sha(PNG)] = b"x" * len(PNG)
        cases.append((pkg, "site-a", "E-CHECKSUM"))
        for pkg, target, code in cases:
            with self.assertRaises(im.ImportError_) as e:
                im.import_package(pkg, {}, target)
            self.assertEqual(e.exception.code, code)
        store = {}
        im.import_package(make_package(), store, "site-a")
        for target in ("site-a", "../evil"):
            with self.assertRaises(im.ImportError_) as e:
                im.import_package(make_package(), store, target)
            self.assertEqual(e.exception.code, "E-SCOPE")

    def test_secret_and_media_manifest_rejected(self):
        with self.assertRaises(im.ImportError_) as e:
            im.import_package(make_package(secret=True), {}, "site-a")
        self.assertEqual(e.exception.code, "E-SECRET")
        pkg = make_package()
        meta = json.loads(pkg["files"]["media/media.json"])
        meta.append(meta[0])
        blob = im.canon(meta)
        pkg["files"]["media/media.json"] = blob
        f = next(x for x in pkg["manifest"]["files"] if x["path"] == "media/media.json")
        f["sha256"], f["bytes"] = sha(blob), len(blob)
        m = pkg["manifest"]
        m["manifest_sha256"] = sha(im.canon({k: v for k, v in m.items() if k != "manifest_sha256"}))
        with self.assertRaises(im.ImportError_) as e:
            im.import_package(pkg, {}, "site-a")
        self.assertEqual(e.exception.code, "E-MEDIA")


if __name__ == "__main__":
    unittest.main()
