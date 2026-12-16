import datetime, importlib.util, json, pathlib, tempfile, unittest
BK = pathlib.Path(__file__).resolve().parents[1] / "website-builder/backup"


def load(n):
    s = importlib.util.spec_from_file_location(n, BK / (n + ".py"))
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m


bk, dr = load("r2_storage"), load("drill")


class BucketTest(unittest.TestCase):
    def test_r2_sigv4(self):
        calls = []

        def stub(m, u, h, b):
            calls.append((m, u, h, b))
            return 200, b"ok"

        now = lambda: datetime.datetime(2026, 1, 2, 3, 4, 5, tzinfo=datetime.timezone.utc)
        r2 = bk.R2Bucket("https://acc.r2.cloudflarestorage.com", "mve-backups", "AKID", "super-secret-value", http=stub, now=now)
        r2.put("backups/b1/manifest.json", b"{}")
        m, url, h, body = calls[-1]
        self.assertEqual(m, "PUT")
        self.assertTrue(url.endswith("/mve-backups/backups/b1/manifest.json"))
        self.assertTrue(h["Authorization"].startswith("AWS4-HMAC-SHA256 Credential=AKID/20260102/auto/s3/aws4_request, SignedHeaders="))
        self.assertEqual((h["x-amz-date"], h["x-amz-content-sha256"]), ("20260102T030405Z", dr.sha(b"{}")))
        self.assertNotIn("super-secret-value", json.dumps(h))
        self.assertEqual(r2.get("backups/b1/manifest.json"), b"ok")
        self.assertTrue(r2.delete("backups/b1/manifest.json"))
        bad = bk.R2Bucket("https://acc.r2.cloudflarestorage.com", "mve-backups", "AKID", "sk", http=lambda *a: (500, b""))
        with self.assertRaises(bk.StorageError) as e:
            bad.put("x.json", b"{}")
        self.assertEqual(e.exception.code, "S-HTTP")
        with self.assertRaises(bk.StorageError) as e:
            bk.R2Bucket.from_env()
        self.assertEqual(e.exception.code, "S-CONFIG")


class DrillTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.b = bk.LocalBucket(self.tmp.name)
        dr.seed_local_backup(self.b, "b1", 1700000000.0)

    def tearDown(self):
        self.tmp.cleanup()

    def put_manifest(self, m):
        m["manifest_sha256"] = dr.sha(dr.canon({k: v for k, v in m.items() if k != "manifest_sha256"}))
        self.b.put("backups/b1/manifest.json", dr.canon(m))

    def test_drill_subset_evidence(self):
        ev = dr.run_drill(self.b, "b1", ["site-a"], now=1700003600.0)["evidence"]
        self.assertEqual((ev["status"], ev["restored_sites"], ev["target_sites"]), ("passed", ["site-a"], ["site-a"]))
        self.assertTrue(ev["checksum_matches"] and ev["tenant_isolated"])
        self.assertEqual((ev["rpo_seconds"], ev["files"]), (3600.0, 6))
        out = dr.run_drill(self.b, "b1", ["site-a"])["restored"]
        self.assertEqual((list(out), list(out["site-a"]["media"])), (["site-a"], ["m-site-a"]))
        full = dr.run_drill(self.b, "b1")["evidence"]
        self.assertEqual(full["restored_sites"], ["site-a", "site-b"])
        self.assertTrue(ev["restored_bytes"] < full["restored_bytes"])

    def test_tamper_missing_scope(self):
        with self.assertRaises(bk.StorageError) as e:
            self.b.put("../x", b"1")
        self.assertEqual(e.exception.code, "S-KEY")
        bad = "backups/b1/tenant/site-a/media/m-site-a"
        good = self.b.get(bad)
        self.b.put(bad, good + b"x")
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "b1", ["site-a"])
        self.assertEqual(e.exception.code, "D-CHECKSUM")
        self.b.put(bad, good)
        for target in (["site-x"], ["nope-b"]):
            with self.assertRaises(dr.DrillError) as e:
                dr.run_drill(self.b, "b1", target)
            self.assertEqual(e.exception.code, "D-SCOPE")
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "nope")
        self.assertEqual(e.exception.code, "D-MISSING")
        self.b.delete("backups/b1/tenant/site-b/site.json")
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "b1", ["site-b"])
        self.assertEqual(e.exception.code, "D-MISSING")

    def test_cross_tenant_secret_version(self):
        m = json.loads(self.b.get("backups/b1/manifest.json"))
        m["site_ids"].append("site-c")
        self.put_manifest(m)
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "b1", ["site-c"])
        self.assertEqual(e.exception.code, "D-SCOPE")
        site = json.loads(self.b.get("backups/b1/tenant/site-a/site.json"))
        site["settings"] = {"api_key": "k"}
        blob = dr.canon(site)
        self.b.put("backups/b1/tenant/site-a/site.json", blob)
        for f in m["files"]:
            if f["path"] == "tenant/site-a/site.json":
                f["sha256"], f["bytes"] = dr.sha(blob), len(blob)
        self.put_manifest(m)
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "b1", ["site-a"])
        self.assertEqual(e.exception.code, "D-SECRET")
        m["schema_version"] = 2
        self.put_manifest(m)
        with self.assertRaises(dr.DrillError) as e:
            dr.run_drill(self.b, "b1", ["site-a"])
        self.assertEqual(e.exception.code, "D-VERSION")

if __name__ == "__main__":
    unittest.main()
