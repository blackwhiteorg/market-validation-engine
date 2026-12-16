import contextlib
import importlib.util
import io
import json
import pathlib
import tempfile
import unittest

BK = pathlib.Path(__file__).resolve().parents[1] / "website-builder/backup"


def load(n):
    s = importlib.util.spec_from_file_location(n, BK / (n + ".py"))
    m = importlib.util.module_from_spec(s)
    s.loader.exec_module(m)
    return m


pf = load("preflight")


class Err(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


class MemBucket:
    def __init__(self):
        self.d = {}

    def put(self, key, data):
        self.d[key] = bytes(data)

    def get(self, key):
        if key not in self.d:
            raise Err("S-NOTFOUND")
        return self.d[key]

    def delete(self, key):
        return self.d.pop(key, None) is not None


def make_backup(bid="stage-1"):
    files = {"tenant/site-a/site.json": b'{"site_id":"site-a"}', "tenant/site-a/media.json": b"[]"}
    m = {"format": "mve.backup", "schema_version": 1, "backup_id": bid, "created_at": 1700000000.0,
         "site_ids": ["site-a"], "files": [{"path": p, "site_id": "site-a", "sha256": pf.sha(files[p]), "bytes": len(files[p])}
                                            for p in sorted(files)]}
    m["manifest_sha256"] = pf.sha(pf.canon(m))
    return {"manifest": m, "files": files}


class PreflightTest(unittest.TestCase):
    def test_probe_and_upload_and_preflight_ready(self):
        with tempfile.TemporaryDirectory() as d:
            b = MemBucket()
            res = pf.preflight(b, "stage-1", env={"R2_ENDPOINT": "x", "R2_BUCKET": "b", "R2_ACCESS_KEY_ID": "a", "R2_SECRET_ACCESS_KEY": "s"})
            self.assertEqual((res["ready"], res["config_env"]["ready"]), (False, True))
            self.assertTrue(res["probe"]["ok"])
            self.assertEqual(res["backup"], {"found": False, "backup_id": "stage-1", "error_code": "S-NOTFOUND"})
            self.assertEqual(pf.upload_backup(b, make_backup()), 3)
            res = pf.preflight(b, "stage-1", env={"R2_ENDPOINT": "x", "R2_BUCKET": "b", "R2_ACCESS_KEY_ID": "a", "R2_SECRET_ACCESS_KEY": "s"})
            self.assertEqual(res["ready"], True)
            self.assertEqual(res["backup"]["manifest_sha256_ok"], True)
            res = pf.preflight(b, "stage-1", env={})
            self.assertEqual((res["ready"], res["config_env"]["ready"]), (False, False))
            self.assertEqual(pf.preflight(b)["backup"], None)

    def test_probe_failure_and_no_secret_values(self):
        class Bad:
            def put(self, key, data):
                raise Err("S-HTTP")

        res = pf.preflight(Bad(), "x", env={"R2_ENDPOINT": "https://secret-host", "R2_BUCKET": "b"})
        self.assertEqual((res["ready"], res["probe"]["ok"], res["probe"]["error_code"]), (False, False, "S-HTTP"))
        txt = json.dumps(res)
        self.assertNotIn("secret-host", txt)
        self.assertEqual(res["config_env"], {"ready": False, "present": {"R2_ENDPOINT": True, "R2_BUCKET": True, "R2_ACCESS_KEY_ID": False, "R2_SECRET_ACCESS_KEY": False}})
        self.assertEqual(pf.config_status({})["ready"], False)

    def test_validate_evidence_and_cli(self):
        ev = {"status": "passed", "backup_id": "b1", "restored_sites": ["site-a"], "files": 6, "restored_bytes": 242,
              "checksum_matches": True, "tenant_isolated": True, "restore_ms": 1.2, "rpo_seconds": 3600.0}
        self.assertEqual(pf.validate_evidence(ev), {"valid": True, "problems": [], "checked_keys": 9})
        bad = dict(ev, checksum_matches=False, status="failed", api_key="k")
        res = pf.validate_evidence(bad)
        self.assertFalse(res["valid"])
        self.assertIn("status", res["problems"])
        self.assertIn("checksum", res["problems"])
        self.assertIn("secret_like:api_key", res["problems"])
        self.assertFalse(pf.validate_evidence("x")["valid"])
        with tempfile.TemporaryDirectory() as d:
            p = pathlib.Path(d) / "ev.json"
            p.write_text(json.dumps(ev))
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                self.assertEqual(pf.main(["--evidence", str(p)]), 0)
            self.assertTrue(json.loads(buf.getvalue())["valid"])
            p.write_text(json.dumps(bad))
            with contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(pf.main(["--evidence", str(p)]), 1)
            buf = io.StringIO()
            with contextlib.redirect_stdout(buf):
                rc = pf.main(["--backup-id", "none"])
            self.assertEqual(rc, 1)
            self.assertEqual(json.loads(buf.getvalue()).get("error_code", "E-CONFIG") != "", True)


if __name__ == "__main__":
    unittest.main()
