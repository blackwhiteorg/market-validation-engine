import hashlib as H, hmac as M, json, re, time, uuid, zlib as Z
from urllib.parse import parse_qs as pq, quote as q, urlparse as up, urlsplit as us
MAX_TTL, MAX_BYTES = 300, 5 * 1024 * 1024
EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "font/woff2": "woff2"}
KEY_RE = re.compile(r"^[A-Za-z0-9._/-]{1,512}$")

class AdapterError(Exception):
    def __init__(self, status, code):
        super().__init__(code); self.status, self.code = status, code

def bad(code="unsafe_image", status=415):
    raise AdapterError(status, code)

def _chunk(k, p):
    return len(p).to_bytes(4, "big") + k + p + (Z.crc32(k + p) & 0xffffffff).to_bytes(4, "big")

def sanitize_image(data, mime):
    if not isinstance(data, (bytes, bytearray)) or len(data) > MAX_BYTES: bad("file_too_large", 413)
    data = bytes(data)
    if mime == "image/png":
        if not data.startswith(b"\x89PNG\r\n\x1a\n"): bad()
        pos, ihdr, idat, end_ok = 8, None, [], False
        while pos + 8 <= len(data):
            size = int.from_bytes(data[pos:pos + 4], "big"); kind = data[pos + 4:pos + 8]; end = pos + 12 + size
            if end > len(data): bad()
            p = data[pos + 8:pos + 8 + size]
            if kind == b"IHDR": ihdr = p
            elif kind == b"IDAT": idat.append(p)
            elif kind == b"IEND": end_ok = True; break
            pos = end
        if not ihdr or len(ihdr) != 13 or not idat or not end_ok: bad()
        try: raw = Z.decompress(b"".join(idat), bufsize=MAX_BYTES + 1)
        except Z.error: bad()
        if len(raw) > MAX_BYTES: bad("file_too_large", 413)
        return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", Z.compress(raw, 9)) + _chunk(b"IEND", b"")
    if mime != "image/jpeg": bad("image_reencode_unavailable")
    if not data.startswith(b"\xff\xd8"): bad()
    out, i, n = bytearray(b"\xff\xd8"), 2, len(data)
    while i < n:
        if data[i] != 0xFF: bad()
        while i < n and data[i] == 0xFF: i += 1
        if i >= n: bad()
        m = data[i]; i += 1
        if m == 0xD9: return bytes(out + b"\xff\xd9")
        if m == 0x01 or 0xD0 <= m <= 0xD7: out += bytes((0xFF, m)); continue
        if i + 2 > n: bad()
        ln = int.from_bytes(data[i:i + 2], "big")
        if ln < 2 or i + ln > n: bad()
        seg = data[i + 2:i + ln]; i += ln
        if 0xE0 <= m <= 0xEF or m == 0xFE: continue
        out += bytes((0xFF, m)) + ln.to_bytes(2, "big") + seg
        if m == 0xDA:
            e = data.find(b"\xff\xd9", i)
            if e < 0: bad()
            return bytes(out + data[i:e + 2])
    bad()

class R2Storage:
    def __init__(self, account_id="test-account", bucket="mve-media", access_key="test-access", secret_key="test-secret", endpoint=None, now=None):
        self.bucket, self.access_key, self._secret = bucket, access_key, secret_key
        self.endpoint = (endpoint or "https://%s.r2.cloudflarestorage.com" % account_id).rstrip("/")
        self.now, self.objects = now or time.time, {}
    def _key(self, k):
        if not isinstance(k, str) or not KEY_RE.match(k) or k.startswith("/") or ".." in k.split("/") or "//" in k: bad("invalid_key", 400)
        return k
    def put(self, k, d):
        k = self._key(k)
        if not isinstance(d, (bytes, bytearray)): bad("invalid_body", 400)
        self.objects[k] = bytes(d); return {"key": k, "size": len(d), "sha256": H.sha256(d).hexdigest()}
    def get(self, k): return self.objects.get(self._key(k))
    def delete(self, k): self.objects.pop(self._key(k), None)
    def _path(self, k): return "/" + q(self.bucket + "/" + k, safe="/~-._")
    def _sig(self, path, exp): return M.new(self._secret.encode(), ("PUT\n%s\n%d" % (path, exp)).encode(), H.sha256).hexdigest()
    def presign_put(self, k, expires=MAX_TTL):
        k = self._key(k)
        try: expires = int(expires)
        except (TypeError, ValueError): bad("invalid_ttl", 422)
        if not 1 <= expires <= MAX_TTL: bad("invalid_ttl", 422)
        exp = int(self.now()) + expires; path = self._path(k)
        return {"url": "%s%s?expires=%d&sig=%s" % (self.endpoint, path, exp, self._sig(path, exp)), "expires_at": exp, "method": "PUT"}
    def verify_put(self, url, method="PUT", key=None):
        if method != "PUT" or not isinstance(url, str): return False
        u = us(url)
        if u.netloc != up(self.endpoint).hostname: return False
        if key is not None and u.path != self._path(self._key(key)): return False
        z = pq(u.query)
        try: exp, sig = int(z["expires"][0]), z["sig"][0]
        except (KeyError, ValueError, IndexError): return False
        if not int(self.now()) <= exp <= int(self.now()) + MAX_TTL: return False
        return M.compare_digest(sig, self._sig(u.path, exp))

class MediaHTTPHandler:
    def __init__(self, api, r2=None, allowed_origins=None, session_from=None, now=None):
        self.api, self.r2, self.allowed_origins = api, r2 or R2Storage(now=now), set(allowed_origins or [])
        self.session_from, self.now, self.logs = session_from or (lambda h: None), now or time.time, []

    def _json(self, s, body, h=None):
        return {"status": s, "headers": {"content-type": "application/json; charset=utf-8", **(h or {})}, "body": json.dumps(body).encode()}

    def _cors(self, o):
        if not o or o not in self.allowed_origins: bad("cors_forbidden", 403)
        return {"access-control-allow-origin": o, "vary": "Origin", "access-control-allow-credentials": "true"}

    def _auth(self, method, h, origin, sid, action):
        cors = self._cors(origin); s = self.session_from(h)
        if not s: bad("unauthenticated", 401)
        if method in ("POST", "DELETE", "PUT", "PATCH") and not M.compare_digest(h.get("x-csrf-token", ""), str(s.get("csrf_token", ""))): bad("csrf_invalid", 403)
        role = s.get("role")
        if role not in ("owner", "editor", "agent"): bad("forbidden", 403)
        if role == "agent" and ("media:%s:%s" % ("delete" if action == "delete" else "upload", sid)) not in (s.get("scopes") or []): bad("forbidden", 403)
        return s, cors

    def _bin(self, r, data, cors, priv):
        h = {"content-type": r["mime_type"], "x-content-type-options": "nosniff",
             "cache-control": "private, no-store" if priv else "public, max-age=31536000, immutable",
             "content-disposition": "inline" if r["mime_type"].startswith("image/") else "attachment"}
        return {"status": 200, "headers": {**h, **cors}, "body": data}

    def handle(self, method, raw_path, headers=None, body=b""):
        method, h = method.upper(), {str(k).lower(): str(v) for k, v in (headers or {}).items()}
        o, u = h.get("origin"), us(raw_path); path, query = u.path, pq(u.query); act, sid, actor = "http", None, None
        def fin(res, act="http", s=None, a=None):
            self.logs.append({"method": method, "path": path, "status": res["status"], "action": act, "site_id": s, "actor_id": a}); return res
        try:
            if method == "OPTIONS":
                c = self._cors(o); c.update({"access-control-allow-methods": "GET, POST, DELETE, OPTIONS",
                    "access-control-allow-headers": "content-type, x-csrf-token, x-file-name, idempotency-key, x-upload-ttl", "access-control-max-age": "600"})
                return fin({"status": 204, "headers": c, "body": b""}, "preflight")
            parts = [p for p in path.split("/") if p]
            if method == "GET" and len(parts) == 3 and parts[0] == "media" and parts[1] in ("public", "private"):
                r, priv = self.api.records.get(parts[2]), parts[1] == "private"
                if not r or r.get("status") != "active" or (not priv and r.get("visibility") != "public"): bad("not_found", 404)
                if priv and not self.api.verify_url(r["site_id"], parts[2], "get", query.get("exp", [""])[0], query.get("sig", [""])[0]): bad("not_found", 404)
                data = self.api.store.get(r["storage_key"])
                if data is None: bad("not_found", 404)
                return fin(self._bin(r, data, self._cors(o) if o else {}, priv), "download")
            if len(parts) < 5 or parts[:3] != ["api", "v1", "sites"]: bad("not_found", 404)
            sid = parts[3]
            if not re.match(r"^[A-Za-z0-9._:-]{1,128}$", sid): bad("invalid_site_id", 400)
            if method == "POST" and len(parts) == 5 and parts[4] == "media":
                s, c = self._auth(method, h, o, sid, "upload"); actor = s["actor_id"]
                if len(body) > MAX_BYTES: bad("file_too_large", 413)
                mime = h.get("content-type", "").split(";")[0].strip().lower()
                data = sanitize_image(body, mime) if mime.startswith("image/") else body
                vis = h.get("x-visibility", "private")
                if vis not in ("private", "public"): bad("invalid_visibility", 422)
                out = self.api.upload(actor, sid, h.get("x-file-name", "file"), h.get("content-type", ""), data, visibility=vis, idem_key=h.get("idempotency-key"))
                return fin(self._json(201, {"asset": out}, c), "upload", sid, actor)
            if method == "POST" and len(parts) == 6 and parts[4] == "media" and parts[5] == "presign":
                s, c = self._auth(method, h, o, sid, "presign"); actor = s["actor_id"]
                mime = h.get("content-type", "image/png").split(";")[0].strip().lower()
                if mime not in ("image/jpeg", "image/png"): bad("image_reencode_unavailable")
                try: ttl = int(h.get("x-upload-ttl", MAX_TTL))
                except ValueError: bad("invalid_ttl", 422)
                out = self.r2.presign_put("sites/%s/private/%s/1/v1.%s" % (sid, uuid.uuid4().hex, EXT[mime]), ttl)
                return fin(self._json(200, {"upload_url": out["url"], "expires_at": out["expires_at"], "method": "PUT"}, c), "presign_put", sid, actor)
            if method == "DELETE" and len(parts) == 6 and parts[4] == "media":
                s, c = self._auth(method, h, o, sid, "delete"); actor = s["actor_id"]
                phys = query.get("physical", ["0"])[0] == "1"
                if phys and s.get("role") != "owner": bad("forbidden", 403)
                out = self.api.delete(actor, sid, parts[5], physical=phys)
                return fin(self._json(200, {"data": out}, c), "delete", sid, actor)
            bad("not_found", 404)
        except AdapterError as e:
            return fin(self._json(e.status, {"error": {"code": e.code}}), act, sid, actor)
        except Exception as e:
            st, code = getattr(e, "status", 500), getattr(e, "code", "internal_error")
            return fin(self._json(st if isinstance(st, int) else 500, {"error": {"code": code if isinstance(code, str) else "internal_error"}}), act, sid, actor)
