"""AWS SigV4 R2/S3 media storage with an injectable transport.

Secrets stay server-side. Errors carry only a status and a code, never a
signed URL, an Authorization header, or a secret value.
"""
import hashlib
import hmac
import os
import re
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone
from urllib.parse import parse_qsl, quote, unquote, urlsplit

MAX_TTL = 300
KEY_RE = re.compile(r"^[A-Za-z0-9._/-]{1,512}$")
EMPTY_SHA256 = hashlib.sha256(b"").hexdigest()


class R2StorageError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


def _fail(status, code):
    raise R2StorageError(status, code)


def _key(k):
    if (not isinstance(k, str) or not KEY_RE.match(k) or k.startswith("/")
            or ".." in k.split("/") or "//" in k):
        _fail(400, "invalid_key")
    return k


def _sha256(data):
    return hashlib.sha256(data).hexdigest()


def _utc(now):
    value = now() if callable(now) else now
    if isinstance(value, datetime):
        if value.tzinfo is None:
            value = value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    return datetime.fromtimestamp(float(value), tz=timezone.utc)


def _default_transport(method, url, headers, body):
    try:
        req = urllib.request.Request(
            url, data=body if method in ("PUT", "POST") else None,
            headers=headers, method=method)
        with urllib.request.urlopen(req, timeout=15) as resp:
            return resp.status, resp.read()
    except urllib.error.HTTPError as e:
        try:
            return e.code, e.read()
        except Exception:
            return e.code, b""
    except Exception:
        raise R2StorageError(502, "storage_unavailable")


class R2Storage:
    """S3-compatible storage; pass transport(method,url,headers,body) for tests."""

    def __init__(self, account_id="test-account", bucket="mve-media",
                 access_key="test-access", secret_key="test-secret",
                 endpoint=None, region="auto", transport=None, now=None):
        if not all(isinstance(v, str) and v for v in (bucket, access_key, secret_key, region)):
            _fail(500, "storage_config")
        endpoint = (endpoint or "https://%s.r2.cloudflarestorage.com" % account_id).rstrip("/")
        parsed = urlsplit(endpoint)
        if parsed.scheme != "https" or not parsed.hostname:
            _fail(500, "storage_config")
        self.endpoint = endpoint
        self.host = parsed.netloc
        self.bucket, self.access_key, self._secret = bucket, access_key, secret_key
        self.region = region
        self.transport = transport or _default_transport
        self.now = now or time.time

    def __repr__(self):
        return "<R2Storage host=%s bucket=%s>" % (self.host, self.bucket)

    @classmethod
    def from_env(cls, transport=None, now=None):
        names = ("R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
        values = [os.environ.get(n, "") for n in names]
        if not all(values):
            _fail(500, "storage_config")
        return cls(endpoint=values[0], bucket=values[1], access_key=values[2],
                   secret_key=values[3], region=os.environ.get("R2_REGION", "auto"),
                   transport=transport, now=now)

    def _path(self, k):
        return "/" + quote(self.bucket, safe="-_.~") + "/" + quote(k, safe="/-_.~")

    @staticmethod
    def _canonical_query(params):
        pairs = sorted((quote(k, safe="-_.~"), quote(str(v), safe="-_.~"))
                       for k, v in params.items())
        return "&".join("%s=%s" % kv for kv in pairs)

    def _signing_key(self, day):
        key = ("AWS4" + self._secret).encode()
        for part in (day, self.region, "s3", "aws4_request"):
            key = hmac.new(key, part.encode(), hashlib.sha256).digest()
        return key

    def _signature(self, method, uri, query, headers, signed, payload, amz_date, day):
        canonical_headers = "".join("%s:%s\n" % (h, headers[h]) for h in sorted(signed))
        canonical = "\n".join([method, uri, query, canonical_headers,
                               ";".join(sorted(signed)), payload])
        scope = "%s/%s/s3/aws4_request" % (day, self.region)
        to_sign = "\n".join(["AWS4-HMAC-SHA256", amz_date, scope,
                             _sha256(canonical.encode())])
        sig = hmac.new(self._signing_key(day), to_sign.encode(), hashlib.sha256).hexdigest()
        return scope, sig

    def presign(self, method, k, expires=MAX_TTL):
        method, k = method.upper(), _key(k)
        if method not in ("PUT", "GET"):
            _fail(422, "invalid_method")
        if isinstance(expires, bool):
            _fail(422, "invalid_ttl")
        try:
            expires = int(expires)
        except (TypeError, ValueError):
            _fail(422, "invalid_ttl")
        if not 1 <= expires <= MAX_TTL:
            _fail(422, "invalid_ttl")
        dt = _utc(self.now)
        amz_date = dt.strftime("%Y%m%dT%H%M%SZ")
        day, uri = amz_date[:8], self._path(k)
        params = {
            "X-Amz-Algorithm": "AWS4-HMAC-SHA256",
            "X-Amz-Credential": "%s/%s/%s/s3/aws4_request" % (self.access_key, day, self.region),
            "X-Amz-Date": amz_date,
            "X-Amz-Expires": str(expires),
            "X-Amz-SignedHeaders": "host",
        }
        query = self._canonical_query(params)
        _, sig = self._signature(method, uri, query, {"host": self.host}, ["host"],
                                 "UNSIGNED-PAYLOAD", amz_date, day)
        url = "%s%s?%s&X-Amz-Signature=%s" % (self.endpoint, uri, query, sig)
        return {"url": url, "expires_at": int(dt.timestamp()) + expires, "method": method}

    def presign_put(self, k, expires=MAX_TTL):
        return self.presign("PUT", k, expires)

    def presign_get(self, k, expires=MAX_TTL):
        return self.presign("GET", k, expires)

    def verify_put(self, url, method="PUT", key=None):
        if method != "PUT" or not isinstance(url, str):
            return False
        try:
            if key is not None:
                key = _key(key)
            u, ep = urlsplit(url), urlsplit(self.endpoint)
            prefix = "/" + quote(self.bucket, safe="-_.~") + "/"
            if u.scheme != "https" or u.netloc != ep.netloc or not u.path.startswith(prefix):
                return False
            if key is not None and u.path != self._path(key):
                return False
            _key(unquote(u.path[len(prefix):]))
            pairs = parse_qsl(u.query, keep_blank_values=True)
            names = [n for n, _ in pairs]
            required = {"X-Amz-Algorithm", "X-Amz-Credential", "X-Amz-Date",
                        "X-Amz-Expires", "X-Amz-SignedHeaders", "X-Amz-Signature"}
            if len(names) != len(set(names)) or set(names) != required:
                return False
            z = dict(pairs)
            if z["X-Amz-Algorithm"] != "AWS4-HMAC-SHA256" or z["X-Amz-SignedHeaders"] != "host":
                return False
            amz_date = z["X-Amz-Date"]
            signed_at = datetime.strptime(amz_date, "%Y%m%dT%H%M%SZ").replace(tzinfo=timezone.utc)
            day = amz_date[:8]
            expected_cred = "%s/%s/%s/s3/aws4_request" % (self.access_key, day, self.region)
            if not hmac.compare_digest(z["X-Amz-Credential"], expected_cred):
                return False
            try:
                expires = int(z["X-Amz-Expires"])
            except (TypeError, ValueError):
                return False
            if not 1 <= expires <= MAX_TTL:
                return False
            now_ts = _utc(self.now).timestamp()
            if now_ts < signed_at.timestamp() - 60 or now_ts > signed_at.timestamp() + expires:
                return False
            query = self._canonical_query({k: v for k, v in z.items() if k != "X-Amz-Signature"})
            _, computed = self._signature("PUT", u.path, query, {"host": self.host}, ["host"],
                                          "UNSIGNED-PAYLOAD", amz_date, day)
            return hmac.compare_digest(z["X-Amz-Signature"], computed)
        except Exception:
            return False

    def _request(self, method, k, body=b""):
        k = _key(k)
        uri = self._path(k)
        dt = _utc(self.now)
        amz_date = dt.strftime("%Y%m%dT%H%M%SZ")
        day = amz_date[:8]
        payload = _sha256(body) if method == "PUT" else EMPTY_SHA256
        headers = {"host": self.host, "x-amz-content-sha256": payload, "x-amz-date": amz_date}
        if method == "PUT":
            headers["content-type"] = "application/octet-stream"
        signed = sorted(headers)
        scope, sig = self._signature(method, uri, "", headers, signed, payload, amz_date, day)
        headers["authorization"] = ("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s"
                                    % (self.access_key, scope, ";".join(signed), sig))
        try:
            status, data = self.transport(method, self.endpoint + uri, headers, body)
        except R2StorageError:
            raise
        except Exception:
            _fail(502, "storage_unavailable")
        return int(status), data

    def put(self, k, data):
        k = _key(k)
        if not isinstance(data, (bytes, bytearray)):
            _fail(400, "invalid_body")
        body = bytes(data)
        status, _ = self._request("PUT", k, body)
        if status >= 300:
            _fail(502, "storage_error")
        return {"key": k, "size": len(body), "sha256": _sha256(body)}

    def get(self, k):
        status, data = self._request("GET", _key(k))
        if status == 404:
            return None
        if status >= 300:
            _fail(502, "storage_error")
        return bytes(data)

    def delete(self, k):
        status, _ = self._request("DELETE", _key(k))
        if status >= 300:
            _fail(502, "storage_error")
        return True
