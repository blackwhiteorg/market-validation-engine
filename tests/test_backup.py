import importlib.util
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("backup", ROOT / "website-builder/backup/backup.py")
bk = importlib.util.module_from_spec(spec)
spec.loader.exec_module(bk)
PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 40


def store():
    return {
        "sites": {
            "site-a": {"pages": [{"site_id": "site-a", "id": "p1", "content_json": {"media_ids": ["m1"]}}],
                       "products": [], "settings": {"brand": "A", "smtp_password": "x", "nested": {"token": "t", "ok": 1}}},
            "site-b": {"pages": [{"site_id": "site-b", "id": "p2", "content_json": {"media_ids": ["m2"]}}],
                       "settings": {"brand": "B", "api_key": "k"}},
        },
        "media": {"site-a": {"m1": bytearray(PNG)}, "site-b": {"m2": bytearray(b"b-media")}},
    }


class BackupTest(unittest.TestCase):
    def test_backup_verify_and_secret_and_tenant_scope(self):
        b = bk.create_backup(store(), ["site-a"], now=1000, retention_days=30, backup_id="b1")
        m = bk.verify_backup(b)
        self.assertEqual(m["format"], "mve.backup")
        self.assertEqual(m["site_ids"], ["site-a"])
        self.assertEqual(m["expires_at"], 1000 + 30 * 86400)
        self.assertTrue(all(f["site_id"] == "site-a" and f["path"].startswith("tenant/site-a/") for f in m["files"]))
        text = b"".join(b["files"].values()).decode("utf-8", errors="ignore")
        for leak in ("site-b", "b-media", "smtp_password", "api_key", "token"):
            self.assertNotIn(leak, text)
        self.assertEqual(len(b["files"]["tenant/site-a/media/m1"]), len(PNG))

    def test_tamper_and_version_detected(self):
        b = bk.create_backup(store(), ["site-a"], now=1000)
        b["files"]["tenant/site-a/site.json"] += b" "
        with self.assertRaises(bk.BackupError) as e:
            bk.verify_backup(b)
        self.assertEqual(e.exception.code, "B-CHECKSUM")
        b = bk.create_backup(store(), ["site-a"], now=1000)
        b["manifest"]["schema_version"] = 2
        with self.assertRaises(bk.BackupError) as e:
            bk.verify_backup(b)
        self.assertEqual(e.exception.code, "B-VERSION")
        b = bk.create_backup(store(), ["site-a"], now=1000)
        b["manifest"]["site_ids"].append("site-b")
        with self.assertRaises(bk.BackupError) as e:
            bk.verify_backup(b)
        self.assertEqual(e.exception.code, "B-MANIFEST")
        b = bk.create_backup(store(), ["site-a"], now=1000)
        b["files"]["tenant/site-b/site.json"] = b"{}"
        with self.assertRaises(bk.BackupError) as e:
            bk.verify_backup(b)
        self.assertEqual(e.exception.code, "B-MANIFEST")

    def test_restore_subset_isolation_and_cross_tenant_ref(self):
        b = bk.create_backup(store(), ["site-a", "site-b"], now=1000)
        out = bk.restore_backup(b, ["site-a"])
        self.assertEqual(list(out["sites"]), ["site-a"])
        self.assertEqual(list(out["media"]), ["site-a"])
        self.assertEqual(out["sites"]["site-a"]["settings"]["nested"], {"ok": 1})
        with self.assertRaises(bk.BackupError) as e:
            bk.restore_backup(b, ["site-x"])
        self.assertEqual(e.exception.code, "B-SCOPE")
        s = store()
        s["sites"]["site-a"]["pages"][0]["site_id"] = "site-b"
        b2 = bk.create_backup(s, ["site-a"], now=1000)
        with self.assertRaises(bk.BackupError) as e:
            bk.restore_backup(b2, ["site-a"])
        self.assertEqual(e.exception.code, "B-SCOPE")
        s = store()
        s["sites"]["site-a"]["pages"][0]["content_json"]["media_ids"] = ["m2"]
        b3 = bk.create_backup(s, ["site-a"], now=1000)
        with self.assertRaises(bk.BackupError) as e:
            bk.restore_backup(b3, ["site-a"])
        self.assertEqual(e.exception.code, "B-SCOPE")

    def test_retention_secure_erase_and_keep_last(self):
        bs = {}
        for i, t in enumerate((1000, 2000, 3000)):
            bid = "b%d" % i
            bs[bid] = bk.create_backup(store(), ["site-a"], now=t, retention_days=10, backup_id=bid)
        res = bk.apply_retention(bs, now=2000 + 10 * 86400 + 1, days=10, keep_last=1)
        self.assertEqual(res["removed"], ["b0", "b1"])
        self.assertEqual(len(res["certificates"]), 2)
        self.assertEqual(res["certificates"][0]["erased_bytes"] > 0, True)
        self.assertTrue(bs["b0"]["erased"] and bs["b1"]["erased"])
        self.assertEqual(bs["b0"]["files"], {})
        self.assertFalse(bs["b2"]["erased"])
        with self.assertRaises(bk.BackupError):
            bk.verify_backup(bs["b0"])
        res2 = bk.apply_retention(bs, now=2000 + 10 * 86400 + 1, days=10, keep_last=1)
        self.assertEqual(res2["removed"], [])


if __name__ == "__main__":
    unittest.main()
