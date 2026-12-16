import copy
import importlib.util
import pathlib
import sqlite3
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("d1_dump", ROOT / "website-builder/backup/d1_dump.py")
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)


def db():
    c = sqlite3.connect(":memory:")
    c.executescript(
        "CREATE TABLE sites(id TEXT PRIMARY KEY,name TEXT,api_secret TEXT);"
        "CREATE TABLE pages(id TEXT PRIMARY KEY,site_id TEXT,title TEXT,content TEXT);"
        "CREATE TABLE orders(id TEXT PRIMARY KEY,site_id TEXT,email TEXT,phone TEXT,total INTEGER,api_token TEXT);"
        "CREATE TABLE users(id TEXT PRIMARY KEY,email TEXT,password_hash TEXT);"
    )
    c.executemany("INSERT INTO sites VALUES(?,?,?)", [("site-a", "A", "top-secret-a"), ("site-b", "B", "top-secret-b")])
    c.executemany("INSERT INTO pages VALUES(?,?,?,?)", [("p1", "site-a", "Home", "hello"), ("p2", "site-b", "BHome", "other")])
    c.execute("INSERT INTO orders VALUES('o1','site-a','a@example.test','09120000000',500,'raw-token-a')")
    c.execute("INSERT INTO users VALUES('u1','user@example.test','hash')")
    c.commit()
    return c


def reseal(d):
    p = {k: v for k, v in d.items() if k != "checksum_sha256"}
    p["checksum_sha256"] = m.sha(m.canon(p))
    return p


class D1DumpTest(unittest.TestCase):
    def test_dump_scope_checksum_and_redaction(self):
        d = m.dump_site(db(), "site-a", now=1000)
        self.assertEqual((d["format"], d["site_id"], d["created_at"]), ("mve.backup.d1", "site-a", 1000))
        self.assertEqual(set(d["tables"]), {"sites", "pages", "orders"})
        self.assertEqual([r["id"] for r in d["tables"]["pages"]["rows"]], ["p1"])
        self.assertNotIn("email", d["tables"]["orders"]["columns"])
        self.assertNotIn("api_secret", d["tables"]["sites"]["columns"])
        raw = m.encode_dump(d).decode()
        for bad in ["site-b", "top-secret", "a@example.test", "09120000000", "raw-token-a", "password_hash", "user@example.test", "p2"]:
            self.assertNotIn(bad, raw)
        self.assertEqual(m.decode_dump(m.encode_dump(d)), d)
        self.assertEqual(m.dump_site(db(), "site-a", now=1000), d)
        with self.assertRaises(m.D1DumpError) as e:
            m.dump_site(db(), "site-missing")
        self.assertEqual(e.exception.code, "D1-SCOPE")
        with self.assertRaises(m.D1DumpError):
            m.dump_site(db(), "../bad")

        bad = copy.deepcopy(d)
        bad["tables"]["pages"]["rows"][0]["title"] = "tampered"
        with self.assertRaises(m.D1DumpError) as e:
            m.verify_dump(bad)
        self.assertEqual(e.exception.code, "D1-CHECKSUM")
        inc = copy.deepcopy(d)
        del inc["tables"]["orders"]
        with self.assertRaises(m.D1DumpError) as e:
            m.verify_dump(inc)
        self.assertEqual(e.exception.code, "D1-CHECKSUM")
        cross = copy.deepcopy(d)
        cross["tables"]["pages"]["rows"][0]["site_id"] = "site-b"
        with self.assertRaises(m.D1DumpError) as e:
            m.verify_dump(reseal(cross))
        self.assertEqual(e.exception.code, "D1-SCOPE")
        sec = copy.deepcopy(d)
        sec["tables"]["orders"]["columns"].append("api_token")
        for row in sec["tables"]["orders"]["rows"]:
            row["api_token"] = "x"
        with self.assertRaises(m.D1DumpError) as e:
            m.verify_dump(reseal(sec))
        self.assertEqual(e.exception.code, "D1-SECRET")
        with self.assertRaises(m.D1DumpError) as e:
            m.decode_dump(b"{broken")
        self.assertEqual(e.exception.code, "D1-MANIFEST")

    def test_restore_integrity_isolation_and_conflicts(self):
        d = m.dump_site(db(), "site-a", now=1000)
        tgt = db()
        tgt.execute("DELETE FROM pages WHERE site_id='site-a'")
        tgt.execute("DELETE FROM orders WHERE site_id='site-a'")
        tgt.execute("DELETE FROM sites WHERE id='site-a'")
        tgt.commit()
        rep = m.restore_dump(tgt, d)
        self.assertEqual(rep["tables"], {"sites": 1, "pages": 1, "orders": 1})
        self.assertEqual(rep["rows"], 3)
        row = tgt.execute("SELECT title,content FROM pages WHERE id='p1'").fetchone()
        self.assertEqual(row, ("Home", "hello"))
        order = tgt.execute("SELECT total,email,phone,api_token FROM orders WHERE id='o1'").fetchone()
        self.assertEqual(order, (500, None, None, None))
        self.assertEqual(tgt.execute("SELECT COUNT(*) FROM pages WHERE site_id='site-b'").fetchone()[0], 1)
        self.assertEqual(tgt.execute("SELECT name FROM sites WHERE id='site-b'").fetchone()[0], "B")
        tgt.execute("UPDATE pages SET title='changed' WHERE id='p1'")
        tgt.commit()
        m.restore_dump(tgt, d, replace=True)
        self.assertEqual(tgt.execute("SELECT title FROM pages WHERE id='p1'").fetchone()[0], "Home")
        self.assertEqual(tgt.execute("SELECT COUNT(*) FROM pages WHERE site_id='site-b'").fetchone()[0], 1)
        with self.assertRaises(m.D1DumpError) as e:
            m.restore_dump(tgt, d)
        self.assertEqual(e.exception.code, "D1-CONFLICT")
        self.assertEqual(tgt.execute("SELECT COUNT(*) FROM pages WHERE id='p1'").fetchone()[0], 1)
        empty = sqlite3.connect(":memory:")
        with self.assertRaises(m.D1DumpError) as e:
            m.restore_dump(empty, d)
        self.assertEqual(e.exception.code, "D1-SCHEMA")
        forged = copy.deepcopy(d)
        forged["tables"]["pages"]["rows"][0]["site_id"] = "site-b"
        with self.assertRaises(m.D1DumpError) as e:
            m.restore_dump(tgt, reseal(forged), replace=True)
        self.assertEqual(e.exception.code, "D1-SCOPE")
        self.assertEqual(tgt.execute("SELECT title FROM pages WHERE id='p1'").fetchone()[0], "Home")


if __name__ == "__main__":
    unittest.main()
