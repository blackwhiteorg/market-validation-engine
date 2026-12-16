import importlib.util
import json
import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("auth_api", ROOT / "website-builder/auth/auth_api.py")
auth = importlib.util.module_from_spec(spec)
spec.loader.exec_module(auth)
ORIGIN = "https://ai.chabooksaz.ir"
PW = "correct-horse-battery"


class AuthTest(unittest.TestCase):
    def setUp(self):
        self.now = [1000.0]
        self.api = auth.SQLiteAuth(iterations=1000, now=lambda: self.now[0])
        self.alice = self.api.signup("alice@example.com", PW, ip="setup")["user"]
        self.bob = self.api.signup("bob@example.com", "another-strong-pass", ip="setup")["user"]
        self.la = self.api.login("alice@example.com", PW)
        self.lb = self.api.login("bob@example.com", "another-strong-pass")

    def tok(self, l):
        return l["cookies"][0].split(";")[0].split("=", 1)[1]

    def csrf(self, l):
        return l["csrf_token"]

    def assertErr(self, status, fn, *args, **kw):
        with self.assertRaises(auth.AuthError) as e:
            fn(*args, **kw)
        self.assertEqual(e.exception.status, status)

    def test_signup_policy_duplicate_no_secret(self):
        for email, pw in [("bad", PW), ("x@example.com", "short"), ("y@example.com", "password1234")]:
            self.assertErr(422, self.api.signup, email, pw, ip="policy")
        self.assertErr(409, self.api.signup, " ALICE@example.com", PW, ip="dup")
        u = self.api.signup("new@example.com", PW, ip="new")["user"]
        row = self.api.db.execute("SELECT pw FROM users WHERE id=?", (u["id"],)).fetchone()
        self.assertTrue(row["pw"].startswith("pbkdf2_sha256$1000$") and PW not in row["pw"])

    def test_cookie_hash_uniform_failure_expiry_rotation_logout(self):
        l = self.api.login("alice@example.com", PW)
        tok = self.tok(l)
        self.assertTrue(self.api.session_info(tok)["authenticated"])
        for email, pw in [("alice@example.com", "wrong"), ("none@example.com", "wrong")]:
            self.assertErr(401, self.api.login, email, pw, ip="fail")
        o = self.api.login("alice@example.com", PW, old_token=tok)
        self.assertErr(401, self.api.session_info, tok)
        self.assertErr(401, self.api.session_info, tok)
        self.now[0] += auth.SESSION_TTL + 1
        a = self.api.login("alice@example.com", PW)
        b = self.api.login("alice@example.com", PW)
        self.api.logout(self.tok(a), ORIGIN, self.csrf(a))
        self.assertErr(401, self.api.session_info, self.tok(a))
        self.api.logout_all(self.tok(b), ORIGIN, self.csrf(b))
        self.assertErr(401, self.api.session_info, self.tok(b))

    def test_csrf_origin_and_no_impersonation(self):
        ta = self.tok(self.la)
        site = self.api.create_site(ta, "Office")
        self.assertErr(403, self.api.logout, ta, ORIGIN, "")
        self.assertErr(403, self.api.logout, ta, "https://evil.example", self.csrf(self.la))
        with self.assertRaises(TypeError):
            self.api.authorize(ta, site["id"], "read", user_id="forged")

    def test_cross_site_and_roles(self):
        ta, tb = self.tok(self.la), self.tok(self.lb)
        site = self.api.create_site(ta, "Alice site")
        self.assertErr(404, self.api.authorize, tb, site["id"], "read")
        self.api.add_member(ta, site["id"], self.bob["id"], "editor", ORIGIN, self.csrf(self.la))
        self.assertEqual(self.api.authorize(tb, site["id"], "write")["role"], "editor")
        offline = self.api.signup("viewer@example.com", PW, ip="v")["user"]
        lv = self.api.login("viewer@example.com", PW)
        self.api.add_member(ta, site["id"], offline["id"], "viewer", ORIGIN, self.csrf(self.la))
        self.assertEqual(self.api.authorize(self.tok(lv), site["id"], "read")["role"], "viewer")
        self.assertErr(403, self.api.authorize, self.tok(lv), site["id"], "write")

    def test_owner_protection_role_change_and_removal(self):
        ta = self.tok(self.la)
        site = self.api.create_site(ta, "Owned")
        self.assertErr(409, self.api.change_role, ta, site["id"], self.alice["id"], "editor", ORIGIN, self.csrf(self.la))
        self.assertErr(409, self.api.remove_member, ta, site["id"], self.alice["id"], ORIGIN, self.csrf(self.la))
        self.api.add_member(ta, site["id"], self.bob["id"], "owner", ORIGIN, self.csrf(self.la))
        self.api.change_role(ta, site["id"], self.bob["id"], "viewer", ORIGIN, self.csrf(self.la))
        self.assertErr(401, self.api.session_info, self.tok(self.lb))
        l2 = self.api.login("bob@example.com", "another-strong-pass")
        self.assertErr(403, self.api.authorize, self.tok(l2), site["id"], "write")
        self.api.remove_member(ta, site["id"], self.bob["id"], ORIGIN, self.csrf(self.la))
        self.assertErr(404, self.api.authorize, self.tok(l2), site["id"], "read")

    def test_rate_limits_and_clean_audit(self):
        for i in range(5):
            self.api.signup("r%d@example.com" % i, PW, ip="1.2.3.4")
        self.assertErr(429, self.api.signup, "r9@example.com", PW, ip="1.2.3.4")
        for _ in range(10):
            self.assertErr(401, self.api.login, "alice@example.com", "wrong-pass-here", ip="9.9.9.9")
        self.assertErr(429, self.api.login, "alice@example.com", PW, ip="9.9.9.9")
        events = self.api.audit_events()
        self.assertTrue({"auth.signup", "auth.login"} <= {e["action"] for e in events})
        text = json.dumps(events)
        self.assertNotIn(PW, text)
        self.assertNotIn(self.tok(self.la), text)


if __name__ == "__main__":
    unittest.main()
