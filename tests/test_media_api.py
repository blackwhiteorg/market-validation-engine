import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("media_api", ROOT / "website-builder/media/media_api.py")
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


def png(w=2, h=3):
    return b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + w.to_bytes(4, "big") + h.to_bytes(4, "big") + b"data"


def jpeg(w=2, h=3):
    return b"\xff\xd8\xff\xc0\x00\x11\x08" + h.to_bytes(2, "big") + w.to_bytes(2, "big") + b"\x00" * 10


WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8


class MediaAPITest(unittest.TestCase):
    def setUp(self):
        self.now = [1000.0]
        roles = {("alice", "a"): "owner", ("bob", "b"): "owner", ("eva", "a"): "editor", ("val", "a"): "viewer"}
        self.api = media.MediaAPI(memberships=lambda u, s: roles.get((u, s)),
                                  signing_key=b"s3cret-sign", now=lambda: self.now[0])

    def up(self, actor="alice", site="a", name="a.png", ct="image/png", data=None, **kw):
        return self.api.upload(actor, site, name, ct, png() if data is None else data, **kw)

    def test_upload_scope_and_cross_site(self):
        r = self.up(data=png(4, 5))
        self.assertNotIn("storage_key", r)
        self.assertEqual((r["site_id"], r["mime_type"], r["size_bytes"]), ("a", "image/png", len(png(4, 5))))
        key = self.api.records[r["id"]]["storage_key"]
        self.assertTrue(key.startswith("sites/a/private/") and "a.png" not in key)
        self.assertEqual(self.api.get("val", "a", r["id"])["id"], r["id"])
        for call, code in [
            (lambda: self.api.get("bob", "a", r["id"]), 403),
            (lambda: self.api.get("bob", "b", r["id"]), 404),
            (lambda: self.api.upload("bob", "a", "x.png", "image/png", png()), 403),
            (lambda: self.api.delete("bob", "a", r["id"]), 403),
            (lambda: self.api.download_url("bob", "b", r["id"]), 404),
        ]:
            with self.assertRaises(media.MediaError) as e:
                call()
            self.assertEqual(e.exception.status, code)

    def test_mime_spoof_svg_polyglot_and_valid_types(self):
        bad = [
            ("image/jpeg", b"plain text not image"),
            ("image/jpeg", b"\x89PNG\r\n\x1a\n<html><body>x</body>"),
            ("image/png", b"<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"),
            ("image/png", png() + b"<script>alert(1)</script>"),
        ]
        for ct, data in bad:
            with self.assertRaises(media.MediaError) as e:
                self.up(ct=ct, data=data)
            self.assertEqual(e.exception.status, 415)
        with self.assertRaises(media.MediaError) as e:
            self.up(ct="text/plain")
        self.assertEqual(e.exception.code, "mime_mismatch")
        self.assertEqual(self.up(ct="image/jpeg", data=jpeg())["mime_type"], "image/jpeg")
        self.assertEqual(self.up(ct="image/webp", data=WEBP)["mime_type"], "image/webp")
        self.assertEqual(self.up(ct="font/woff2", data=b"wOF2" + b"\x00" * 10)["mime_type"], "font/woff2")

    def test_limits(self):
        with self.assertRaises(media.MediaError) as e:
            self.up(data=png() + b"\x00" * media.MAX_BYTES)
        self.assertEqual(e.exception.status, 413)
        files = [("f%d.png" % i, "image/png", png()) for i in range(21)]
        with self.assertRaises(media.MediaError) as e:
            self.api.upload_batch("alice", "a", files)
        self.assertEqual(e.exception.code, "batch_too_large")
        with self.assertRaises(media.MediaError) as e:
            self.up(data=png(6001, 10))
        self.assertEqual(e.exception.code, "dimensions_too_large")
        self.assertEqual(len(self.api.upload_batch("alice", "a", files[:20])), 20)

    def test_signed_url_ttl_tamper_roles_delete(self):
        r = self.up()
        out = self.api.download_url("alice", "a", r["id"])
        sig = out["url"].split("sig=")[1]
        self.assertTrue(out["url"].startswith("/media/private/"))
        self.assertTrue(self.api.verify_url("a", r["id"], "get", out["expires_at"], sig))
        self.assertFalse(self.api.verify_url("a", r["id"], "put", out["expires_at"], sig))
        self.assertFalse(self.api.verify_url("b", r["id"], "get", out["expires_at"], sig))
        self.assertFalse(self.api.verify_url("a", r["id"], "get", out["expires_at"], "0" * 32))
        self.now[0] += 301
        self.assertFalse(self.api.verify_url("a", r["id"], "get", out["expires_at"], sig))
        for ttl in (0, 901):
            with self.assertRaises(media.MediaError) as e:
                self.api.download_url("alice", "a", r["id"], ttl=ttl)
            self.assertEqual(e.exception.status, 422)
        pub = self.up(visibility="public")
        self.assertEqual(self.api.download_url("alice", "a", pub["id"]),
                         {"url": "/media/public/%s" % pub["id"], "expires_at": None})
        with self.assertRaises(media.MediaError):
            self.up(actor="val")
        with self.assertRaises(media.MediaError) as e:
            self.api.delete("eva", "a", r["id"], physical=True)
        self.assertEqual(e.exception.status, 403)
        self.api.delete("eva", "a", r["id"])
        with self.assertRaises(media.MediaError):
            self.api.get("alice", "a", r["id"])
        r2 = self.up()
        key = self.api.records[r2["id"]]["storage_key"]
        self.api.delete("alice", "a", r2["id"], physical=True)
        self.assertIsNone(self.api.store.get(key))

    def test_idem_name_cleanup_export(self):
        r = self.up(name="../../evil\r\n.jpg", idem_key="k1")
        rec = self.api.records[r["id"]]
        self.assertEqual(rec["original_name"], "evil.jpg")
        self.assertNotIn("..", rec["storage_key"])
        self.assertNotIn("evil", rec["storage_key"])
        self.assertEqual(self.up(idem_key="k1")["id"], r["id"])
        with self.assertRaises(media.MediaError) as e:
            self.up(idem_key="k1", data=png(9, 9))
        self.assertEqual(e.exception.status, 409)
        old, live = self.up(), self.up()
        ro = self.api.records[old["id"]]
        ro["status"], ro["created_at"] = "pending", self.now[0] - 90000
        self.api.records[live["id"]]["status"] = "pending"
        self.assertEqual(self.api.cleanup_orphans(), 1)
        self.assertEqual(ro["status"], "deleted")
        self.assertIsNone(self.api.store.get(ro["storage_key"]))
        self.assertEqual(self.api.cleanup_orphans(), 0)
        self.api.download_url("alice", "a", r["id"])
        text = self.api.export_manifest("alice", "a") + json.dumps(self.api.audit)
        self.assertNotIn("sig=", text)
        self.assertNotIn("s3cret-sign", text)
        self.assertNotIn("storage_key", json.dumps(self.api.get("alice", "a", r["id"])))
        with self.assertRaises(media.MediaError) as e:
            self.api.export_manifest("eva", "a")
        self.assertEqual(e.exception.status, 403)


if __name__ == "__main__":
    unittest.main()
