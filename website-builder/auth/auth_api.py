import hashlib, hmac, re, secrets, sqlite3, time, uuid

SESSION_TTL = 7 * 86400
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
COMMON = {"password1234", "123456789012", "qwertyuiop12", "letmein12345", "admin1234567"}
ROLES = ("owner", "editor", "viewer")
ALLOW = {"read": ("owner", "editor", "viewer"), "write": ("owner", "editor"), "manage": ("owner",)}


class AuthError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


def _hash_password(password, iterations=210000, salt=None):
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, iterations)
    return "pbkdf2_sha256$%d$%s$%s" % (iterations, salt.hex(), digest.hex())


def _verify_password(password, stored):
    try:
        _, it, salt, expected = stored.split("$")
        got = _hash_password(password, int(it), bytes.fromhex(salt)).split("$")[-1]
        return hmac.compare_digest(got, expected)
    except (ValueError, TypeError):
        return False


def _th(token):
    return hashlib.sha256((token or "").encode()).hexdigest()

class SQLiteAuth:
    def __init__(self, path=":memory:", now=None, iterations=210000, origins=("https://ai.chabooksaz.ir",)):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory=sqlite3.Row
        self.now = now or time.time
        self.iterations = iterations
        self.origins=set(origins)
        self.rate={}
        self.db.executescript(
"CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE,pw TEXT,name TEXT,status TEXT,created_at REAL);"
"CREATE TABLE IF NOT EXISTS sessions(th TEXT PRIMARY KEY,user_id TEXT,csrf TEXT,created_at REAL,expires_at REAL,revoked_at REAL);"
"CREATE TABLE IF NOT EXISTS members(site_id TEXT,user_id TEXT,role TEXT,active INTEGER,PRIMARY KEY(site_id,user_id));"
"CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT,site_id TEXT,action TEXT,result TEXT,at REAL);")

    def _audit(self, actor, sid, action, result):
        self.db.execute("INSERT INTO audit(actor,site_id,action,result,at) VALUES(?,?,?,?,?)",
                        (actor, sid, action, result, self.now()))
        self.db.commit()

    def _limit(self, bucket, key, limit, window):
        t = self.now()
        hits = [x for x in self.rate.get((bucket, key), []) if x > t - window]
        if len(hits) >= limit:
            self.rate[(bucket, key)] = hits
            raise AuthError(429, "rate_limited")
        hits.append(t)
        self.rate[(bucket, key)] = hits

    def _session(self, token):
        r = self.db.execute("SELECT * FROM sessions WHERE th=?", (_th(token),)).fetchone()
        if not r or r["revoked_at"] is not None or r["expires_at"] <= self.now():
            raise AuthError(401, "unauthenticated")
        return r

    def _user(self, uid):
        r = self.db.execute("SELECT id,email,name,status,created_at FROM users WHERE id=?", (uid,)).fetchone()
        if not r or r["status"] != "active":
            raise AuthError(401, "unauthenticated")
        return {"id": r["id"], "email": r["email"], "display_name": r["name"], "created_at": r["created_at"]}

    def _mutate(self, token, origin, csrf):
        r = self._session(token)
        if origin not in self.origins:
            raise AuthError(403, "bad_origin")
        if not csrf or not hmac.compare_digest(_th(csrf), r["csrf"]):
            raise AuthError(403, "bad_csrf")
        return r

    def signup(self, email, password, display_name="", ip=""):
        self._limit("signup", ip, 5, 3600)
        email = (email or "").strip().lower()
        name = re.sub(r"[\x00-\x1f\x7f]", "", display_name or "").strip()[:80]
        if not EMAIL_RE.match(email) or len(email) > 254:
            raise AuthError(422, "invalid_email")
        if not isinstance(password, str) or len(password) < 12 or password.lower() in COMMON:
            raise AuthError(422, "weak_password")
        uid = str(uuid.uuid4())
        try:
            self.db.execute("INSERT INTO users VALUES(?,?,?,?,?,?)",
                            (uid, email, _hash_password(password, self.iterations), name, "active", self.now()))
            self.db.commit()
        except sqlite3.IntegrityError:
            self._audit(None, None, "auth.signup", "conflict")
            raise AuthError(409, "conflict")
        self._audit(uid, None, "auth.signup", "ok")
        return {"user": self._user(uid)}

    def login(self, email, password, ip="", old_token=None):
        email = (email or "").strip().lower()
        self._limit("login", ip + "|" + email, 10, 900)
        r = self.db.execute("SELECT id,pw FROM users WHERE email=? AND status='active'", (email,)).fetchone()
        if not r or not _verify_password(password or "", r["pw"]):
            self._audit(r["id"] if r else None, None, "auth.login", "fail")
            raise AuthError(401, "invalid_credentials")
        if old_token:
            self.db.execute("UPDATE sessions SET revoked_at=? WHERE th=?", (self.now(), _th(old_token)))
        token, csrf = secrets.token_urlsafe(32), secrets.token_urlsafe(24)
        self.db.execute("INSERT INTO sessions VALUES(?,?,?,?,?,NULL)",
                        (_th(token), r["id"], _th(csrf), self.now(), self.now() + SESSION_TTL))
        self.db.commit()
        self._audit(r["id"], None, "auth.login", "ok")
        return {"user": self._user(r["id"]), "csrf_token": csrf, "cookies": [
            "mve_session=%s; HttpOnly; Secure; SameSite=Lax; Path=/" % token,
            "mve_csrf=%s; Secure; SameSite=Lax; Path=/" % csrf]}

    def session_info(self, token):
        r = self._session(token)
        return {"authenticated": True, "user": self._user(r["user_id"])}

    def logout(self, token, origin, csrf):
        r = self._mutate(token, origin, csrf)
        self.db.execute("UPDATE sessions SET revoked_at=? WHERE th=?", (self.now(), r["th"]))
        self.db.commit()
        self._audit(r["user_id"], None, "auth.logout", "ok")

    def logout_all(self, token, origin, csrf):
        r = self._mutate(token, origin, csrf)
        self.db.execute("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL",
                        (self.now(), r["user_id"]))
        self.db.commit()
        self._audit(r["user_id"], None, "auth.logout_all", "ok")

    def create_site(self, token, name):
        r = self._session(token)
        name = re.sub(r"\s+", " ", name or "").strip()
        if not 1 <= len(name) <= 80:
            raise AuthError(422, "invalid_name")
        sid = str(uuid.uuid4())
        self.db.execute("INSERT INTO members VALUES(?,?,?,1)", (sid, r["user_id"], "owner"))
        self.db.commit()
        self._audit(r["user_id"], sid, "site.create", "ok")
        return {"id": sid, "name": name}

    def _owner(self, token, sid):
        r = self._session(token)
        m = self.db.execute("SELECT role FROM members WHERE site_id=? AND user_id=? AND active=1",
                            (sid, r["user_id"])).fetchone()
        if not m or m["role"] != "owner":
            raise AuthError(404 if not m else 403, "forbidden")
        return r["user_id"]

    def _owners(self, sid):
        return self.db.execute("SELECT COUNT(*) FROM members WHERE site_id=? AND role='owner' AND active=1",
                               (sid,)).fetchone()[0]

    def add_member(self, token, sid, uid, role, origin, csrf):
        actor = self._owner(token, sid)
        self._mutate(token, origin, csrf)
        if role not in ROLES:
            raise AuthError(422, "invalid_role")
        if not self.db.execute("SELECT 1 FROM users WHERE id=?", (uid,)).fetchone():
            raise AuthError(404, "not_found")
        self.db.execute("INSERT INTO members VALUES(?,?,?,1) ON CONFLICT(site_id,user_id) DO UPDATE SET role=excluded.role,active=1",
                        (sid, uid, role))
        self.db.commit()
        self._audit(actor, sid, "member.add", "ok")

    def _member(self, sid, uid):
        return self.db.execute("SELECT role FROM members WHERE site_id=? AND user_id=? AND active=1",
                               (sid, uid)).fetchone()

    def change_role(self, token, sid, uid, role, origin, csrf):
        actor = self._owner(token, sid)
        self._mutate(token, origin, csrf)
        if role not in ROLES:
            raise AuthError(422, "invalid_role")
        m = self._member(sid, uid)
        if not m:
            raise AuthError(404, "not_found")
        if m["role"] == "owner" and role != "owner" and self._owners(sid) <= 1:
            raise AuthError(409, "last_owner")
        self.db.execute("UPDATE members SET role=? WHERE site_id=? AND user_id=?", (role, sid, uid))
        self.db.execute("UPDATE sessions SET revoked_at=? WHERE user_id=? AND revoked_at IS NULL", (self.now(), uid))
        self.db.commit()
        self._audit(actor, sid, "member.role_change", "ok")

    def remove_member(self, token, sid, uid, origin, csrf):
        actor = self._owner(token, sid)
        self._mutate(token, origin, csrf)
        m = self._member(sid, uid)
        if not m:
            raise AuthError(404, "not_found")
        if m["role"] == "owner" and self._owners(sid) <= 1:
            raise AuthError(409, "last_owner")
        self.db.execute("UPDATE members SET active=0 WHERE site_id=? AND user_id=?", (sid, uid))
        self.db.commit()
        self._audit(actor, sid, "member.remove", "ok")

    def authorize(self, token, sid, action="read"):
        r = self._session(token)
        m = self._member(sid, r["user_id"])
        if not m:
            raise AuthError(404, "not_found")
        if m["role"] not in ALLOW[action]:
            raise AuthError(403, "forbidden")
        return {"user_id": r["user_id"], "site_id": sid, "role": m["role"]}

    def audit_events(self):
        return [dict(r) for r in self.db.execute("SELECT actor,site_id,action,result,at FROM audit ORDER BY id")]
