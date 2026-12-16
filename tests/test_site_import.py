import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("site_import", ROOT / "website-builder/export/site_import.py")
im = importlib.util.module_from_spec(spec)
spec.loader.exec_module(im)
export_spec = importlib.util.spec_from_file_location("site_export", ROOT / "website-builder/export/site_export.py")
ex = importlib.util.module_from_spec(export_spec)
export_spec.loader.exec_module(ex)
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 50
sha = im.sha


def resign(pkg):
    files = pkg["files"]
    pkg["manifest"]["files"] = [{"path": p, "sha256": sha(files[p]), "bytes": len(files[p])} for p in sorted(files)]
    m = pkg["manifest"]
    m["manifest_sha256"] = sha(im.canon({k: v for k, v in m.items() if k != "manifest_sha256"}))
    return pkg


def full_repo():
    a, b = "site-a", "site-b"
    return {
        "sites": [{"id": a, "site_id": a, "site_type": "shop", "name": "A Shop", "public_slug": "a", "status": "published"},
                  {"id": b, "site_id": b, "site_type": "corporate", "name": "B", "public_slug": "b"}],
        "settings": [{"site_id": a, "settings_json": {"brand": "A", "smtp_password": "x", "nested": {"token": "t", "ok": 1}}},
                     {"site_id": b, "settings_json": {"brand": "B", "secret": "b"}}],
        "pages": [{"site_id": a, "id": "p1", "slug": "home", "title": "A home", "custom_meta": {"keep": True},
                   "content_json": {"blocks": [{"type": "hero", "text": "Hi"}], "media_ids": ["m1"], "media_asset_id": "m1"}, "version": 2},
                  {"site_id": b, "id": "p2", "slug": "home", "title": "B home"}],
        "modules": [{"site_id": a, "id": "mod1", "module_key": "hero", "enabled": 1, "config_json": {"ok": True}}],
        "releases": [{"site_id": a, "id": "r1", "version_no": 1, "status": "published"}],
        "domains": [{"site_id": a, "id": "d1", "hostname": "a.example", "status": "active"}],
        "categories": [{"site_id": a, "id": "c1", "slug": "cat", "name": "Cat"}, {"site_id": b, "id": "c2", "slug": "cat"}],
        "products": [{"site_id": a, "id": "pr1", "category_id": "c1", "media_id": "m1", "slug": "p", "title": "P",
                      "data_json": {"token": "no", "sku": "SKU-1"}},
                     {"site_id": b, "id": "pr2", "category_id": "c2", "slug": "p"}],
        "orders": [{"site_id": a, "id": "o1", "customer": {"name": "redacted"}}],
        "order_items": [{"site_id": a, "id": "oi1", "order_id": "o1", "product_id": "pr1"}],
        "media": [{"site_id": a, "media_id": "m1", "original_name": "../../a.png", "mime_type": "image/png",
                   "width": 2, "height": 3, "data": PNG},
                  {"site_id": b, "media_id": "m2", "original_name": "b.png", "mime_type": "image/png", "data": PNG}],
    }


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

    def test_real_export_import_round_trip_compares_content_and_assets(self):
        pkg = ex.export_site(full_repo(), "site-a", now="2026-01-01T00:00:00Z", package_id="round-1")
        self.assertTrue(ex.verify_package(pkg))
        self.assertTrue(im.verify_package(pkg))
        store = {}
        rep = im.import_package(pkg, store, "site-target", now="2026-01-02T00:00:00Z")["report"]
        self.assertTrue(rep["regenerated_ids"])
        for name in im.ENTITY_FILES + ("media",):
            self.assertEqual(rep["counts"][name], pkg["manifest"]["counts"][name], name)
        idm = rep["id_map"]
        target = store["sites"]["site-target"]
        self.assertEqual(target["site"]["name"], "A Shop")
        self.assertEqual(target["site"]["public_slug"], "a")
        self.assertEqual(target["settings"]["settings_json"], {"brand": "A", "nested": {"ok": 1}})
        page = target["pages"][0]
        self.assertEqual(page["id"], idm["p1"])
        self.assertEqual((page["slug"], page["title"], page["version"]), ("home", "A home", 2))
        self.assertEqual(page["custom_meta"], {"keep": True})
        self.assertEqual(page["content_json"]["blocks"], [{"type": "hero", "text": "Hi"}])
        self.assertEqual(page["content_json"]["media_ids"], [idm["m1"]])
        self.assertEqual(page["content_json"]["media_asset_id"], idm["m1"])
        product = target["products"][0]
        self.assertEqual((product["category_id"], product["media_id"]), (idm["c1"], idm["m1"]))
        self.assertEqual(product["data_json"]["sku"], "SKU-1")
        item = target["order_items"][0]
        self.assertEqual((item["order_id"], item["product_id"]), (idm["o1"], idm["pr1"]))
        self.assertEqual(target["domains"][0]["hostname"], "a.example")
        self.assertEqual(set(store["media"]["site-target"]), {idm["m1"]})
        self.assertEqual(store["media"]["site-target"][idm["m1"]], PNG)
        meta = store["media"]["site-target:meta"][idm["m1"]]
        self.assertEqual((meta["original_name"], meta["mime_type"], meta["width"], meta["height"]),
                         ("a.png", "image/png", 2, 3))
        self.assertEqual(meta["sha256"], sha(PNG))
        self.assertTrue(meta["storage_key"].startswith("tenant/site-target/media/"))
        self.assertNotIn("site-a", json.dumps(target))
        self.assertNotIn("smtp_password", json.dumps(target))

    def test_executable_and_unsupported_files_rejected_without_publish(self):
        old = "media/m1/%s.png" % sha(PNG)
        cases = []
        pkg = make_package()
        evil = b"\x7fELF" + b"\x00" * 50
        pkg["files"][old] = evil
        meta = json.loads(pkg["files"]["media/media.json"])
        meta[0]["sha256"], meta[0]["size_bytes"] = sha(evil), len(evil)
        pkg["files"]["media/media.json"] = im.canon(meta)
        cases.append((resign(pkg), "E-MEDIA"))
        pkg = make_package()
        script = b"#!/bin/sh\nrm -rf /\n"
        pkg["files"][old] = script
        meta = json.loads(pkg["files"]["media/media.json"])
        meta[0]["sha256"], meta[0]["size_bytes"] = sha(script), len(script)
        pkg["files"]["media/media.json"] = im.canon(meta)
        cases.append((resign(pkg), "E-MEDIA"))
        pkg = make_package()
        pkg["files"]["media/m1/payload.sh"] = pkg["files"].pop(old)
        cases.append((resign(pkg), "E-MEDIA"))
        pkg = make_package()
        meta = json.loads(pkg["files"]["media/media.json"])
        meta[0]["mime_type"] = "application/x-sh"
        pkg["files"]["media/media.json"] = im.canon(meta)
        cases.append((resign(pkg), "E-MEDIA"))
        pkg = make_package()
        pkg["files"]["bin/tool"] = b"#!/bin/sh\n"
        cases.append((resign(pkg), "E-CONTAINER"))
        pkg = make_package()
        pkg["files"]["data/site.json"] = im.canon({"site_id": "site-b", "name": "B"})
        cases.append((resign(pkg), "E-SCOPE"))
        keep = {"sites": {"existing": {"site": {"name": "Keep"}}}, "media": {}}
        for pkg, code in cases:
            with self.assertRaises(im.ImportError_) as e:
                im.import_package(pkg, keep, "site-new")
            self.assertEqual(e.exception.code, code)
            self.assertEqual(keep, {"sites": {"existing": {"site": {"name": "Keep"}}}, "media": {}})
        with self.assertRaises(im.ImportError_) as e:
            im.import_package(make_package(), keep, "existing")
        self.assertEqual(e.exception.code, "E-SCOPE")
        self.assertEqual(keep["sites"]["existing"]["site"]["name"], "Keep")

    def test_container_limits_and_schema_version_rejected(self):
        pkg = make_package()
        total = sum(len(b) for b in pkg["files"].values())
        for limits in ({"max_files": len(pkg["files"]) - 1},
                       {"max_file_bytes": max(len(b) for b in pkg["files"].values()) - 1},
                       {"max_total_bytes": total - 1}, {"max_manifest_bytes": 10},
                       {"max_files": True}):
            with self.assertRaises(im.ImportError_) as e:
                im.verify_package(pkg, limits=limits)
            self.assertEqual(e.exception.code, "E-CONTAINER")
        store = {}
        with self.assertRaises(im.ImportError_) as e:
            im.import_package(pkg, store, "site-new", limits={"max_total_bytes": total - 1})
        self.assertEqual(e.exception.code, "E-CONTAINER")
        self.assertNotIn("sites", store)
        for version in ({"major": 2, "minor": 0}, {"major": 1, "minor": 1}, {"major": 1, "minor": -1},
                        {"major": True, "minor": 0}, {}):
            p = make_package()
            p["manifest"]["schema_version"] = version
            with self.assertRaises(im.ImportError_) as e:
                im.verify_package(p)
            self.assertEqual(e.exception.code, "E-VERSION")
        p = make_package()
        p["manifest"]["encryption"] = {"alg": "scrypt"}
        with self.assertRaises(im.ImportError_) as e:
            im.verify_package(p)
        self.assertEqual(e.exception.code, "E-DECRYPT")


if __name__ == "__main__":
    unittest.main()
