import hashlib, hmac, os, pathlib, urllib.parse, urllib.request
from datetime import datetime, timezone


class StorageError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def _key(key):
    if not isinstance(key, str) or not key or key[0] == "/" or "\\" in key or ".." in key.split("/"):
        raise StorageError("S-KEY")
    return key


class LocalBucket:
    def __init__(self, root):
        self.root = pathlib.Path(root)

    def _p(self, k):
        return self.root / _key(k)

    def put(self, key, data):
        p = self._p(key)
        p.parent.mkdir(parents=True, exist_ok=True)
        t = p.with_name(p.name + ".tmp")
        t.write_bytes(bytes(data))
        t.replace(p)

    def get(self, key):
        p = self._p(key)
        if not p.is_file():
            raise StorageError("S-NOTFOUND")
        return p.read_bytes()

    def delete(self, key):
        p = self._p(key)
        if p.is_file():
            p.unlink()
            return True
        return False


class R2Bucket:
    def __init__(self, endpoint, bucket, access_key, secret_key, region="auto", http=None, now=None):
        self.endpoint = endpoint.rstrip("/")
        self.host = urllib.parse.urlparse(self.endpoint).netloc
        self.bucket, self.ak, self.sk, self.region = bucket, access_key, secret_key, region
        self.http = http or self._url
        self.now = now or (lambda: datetime.now(timezone.utc))

    @classmethod
    def from_env(cls):
        v = [os.environ.get(n, "") for n in ("R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")]
        if not all(v):
            raise StorageError("S-CONFIG")
        return cls(*v)

    @staticmethod
    def _url(m, u, h, b):
        try:
            req = urllib.request.Request(u, data=b if m == "PUT" else None, headers=h, method=m)
            with urllib.request.urlopen(req, timeout=15) as r:
                return r.status, r.read()
        except Exception:
            raise StorageError("S-HTTP")

    def _req(self, m, key=None, body=b""):
        path = "/" + self.bucket + "/" + urllib.parse.quote(_key(key), safe="/-_.~")
        ph = hashlib.sha256(body).hexdigest()
        dt = self.now().strftime("%Y%m%dT%H%M%SZ")
        day = dt[:8]
        hs = {"host": self.host, "x-amz-content-sha256": ph, "x-amz-date": dt}
        if m == "PUT":
            hs["content-type"] = "application/octet-stream"
        sh = ";".join(sorted(hs))
        ch = "".join("%s:%s\n" % (k, hs[k]) for k in sorted(hs))
        cr = "\n".join([m, path, "", ch, sh, ph])
        scope = "%s/%s/s3/aws4_request" % (day, self.region)
        sts = "\n".join(["AWS4-HMAC-SHA256", dt, scope, hashlib.sha256(cr.encode()).hexdigest()])
        k = ("AWS4" + self.sk).encode()
        for part in (day, self.region, "s3", "aws4_request"):
            k = hmac.new(k, part.encode(), hashlib.sha256).digest()
        sig = hmac.new(k, sts.encode(), hashlib.sha256).hexdigest()
        h = {k2: v for k2, v in hs.items() if k2 != "host"}
        h["Host"] = self.host
        h["Authorization"] = "AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s" % (self.ak, scope, sh, sig)
        status, resp = self.http(m, self.endpoint + path, h, body)
        if status >= 300:
            raise StorageError("S-HTTP")
        return resp

    def put(self, key, data):
        self._req("PUT", key, bytes(data))

    def get(self, key):
        try:
            return self._req("GET", key)
        except StorageError:
            raise StorageError("S-NOTFOUND")

    def delete(self, key):
        self._req("DELETE", key)
        return True
