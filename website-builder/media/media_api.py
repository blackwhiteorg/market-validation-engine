"""Site-scoped media API core and storage adapter per docs/media-storage-contract.md."""
import hashlib
import hmac
import json
import re
import uuid
from datetime import datetime, timezone

MAX_BYTES = 5 * 1024 * 1024
MAX_DIM, MAX_BATCH, MAX_FILES, QUOTA = 6000, 20, 2000, 500 * 1024 * 1024
TTL, MAX_TTL = 300, 900
EXT = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif", "font/woff2": "woff2"}
LIVE = ("pending", "active")


class MediaError(Exception):
    def __init__(self, status, code):
        super().__init__(code)
        self.status, self.code = status, code


class MemoryObjectStore:
    def __init__(self):
        self.objects = {}

    def put(self, key, data):
        self.objects[key] = data

    def get(self, key):
        return self.objects.get(key)

    def delete(self, key):
        self.objects.pop(key, None)


def sniff(d):
    if d.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if d.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(d) >= 12 and d[:4] == b"RIFF" and d[8:12] == b"WEBP":
        return "image/webp"
    if len(d) >= 12 and d[4:8] == b"ftyp" and d[8:12] in (b"avif", b"avis"):
        return "image/avif"
    return "font/woff2" if d.startswith(b"wOF2") else None


def dims(mime, d):
    if mime == "image/png" and len(d) >= 24:
        return int.from_bytes(d[16:20], "big"), int.from_bytes(d[20:24], "big")
    if mime == "image/jpeg":
        i = 2
        while i + 9 < len(d):
            if d[i] != 0xFF:
                i += 1
                continue
            m = d[i + 1]
            if m in (0xC0, 0xC1, 0xC2):
                return int.from_bytes(d[i + 7:i + 9], "big"), int.from_bytes(d[i + 5:i + 7], "big")
            i += 2 if m == 0xD8 or m == 0xD9 or 0xD0 <= m <= 0xD7 else 2 + int.from_bytes(d[i + 2:i + 4], "big")
    return None


def clean_name(n):
    n = re.sub(r"[\x00-\x1f\x7f]", "", (n or "").replace("\\", "/").split("/")[-1]).strip()
    return (n or "file")[:255]


class MediaAPI:
    def __init__(self, store=None, memberships=None, signing_key=b"test-key", now=None):
        self.store = store or MemoryObjectStore()
        self.memberships = memberships or (lambda u, s: None)
        self.signing_key = signing_key
        self.now = now or (lambda: datetime.now(timezone.utc).timestamp())
        self.records, self.idem, self.audit = {}, {}, []

    def _role(self, actor, sid, allowed):
        if self.memberships(actor, sid) not in allowed:
            raise MediaError(403, "forbidden")

    def _find(self, actor, sid, aid):
        self._role(actor, sid, ("owner", "editor", "viewer"))
        r = self.records.get(aid)
        if not r or r["site_id"] != sid or r["status"] == "deleted" or not r["storage_key"].startswith("sites/%s/" % sid):
            raise MediaError(404, "not_found")
        return r

    def upload(self, actor, sid, name, ct, data, visibility="private", idem_key=None):
        self._role(actor, sid, ("owner", "editor"))
        if visibility not in ("public", "private"):
            raise MediaError(422, "invalid_visibility")
        digest = hashlib.sha256(data).hexdigest()
        if idem_key and (sid, idem_key) in self.idem:
            aid, old = self.idem[(sid, idem_key)]
            if digest != old:
                raise MediaError(409, "idempotency_conflict")
            return self._view(self.records[aid])
        if not data:
            raise MediaError(400, "empty_file")
        if len(data) > MAX_BYTES:
            raise MediaError(413, "file_too_large")
        mime = sniff(data)
        if not mime:
            raise MediaError(415, "unsupported_type")
        if ct and ct.split(";")[0].strip().lower() != mime:
            raise MediaError(415, "mime_mismatch")
        low = data[:1024].lower()
        if b"<script" in low or b"<?xml" in low or b"<!doctype html" in low:
            raise MediaError(415, "unsafe_content")
        wh = dims(mime, data)
        if wh and (wh[0] > MAX_DIM or wh[1] > MAX_DIM):
            raise MediaError(422, "dimensions_too_large")
        live = [r for r in self.records.values() if r["site_id"] == sid and r["status"] in LIVE]
        if len(live) >= MAX_FILES:
            raise MediaError(413, "site_file_limit")
        if sum(r["size_bytes"] for r in live) + len(data) > QUOTA:
            raise MediaError(413, "site_quota_exceeded")
        aid = str(uuid.uuid4())
        key = "sites/%s/%s/%s/1/v1.%s" % (sid, visibility, aid, EXT[mime])
        self.store.put(key, data)
        r = {"id": aid, "site_id": sid, "storage_key": key, "bucket_class": visibility,
             "original_name": clean_name(name), "mime_type": mime, "size_bytes": len(data),
             "checksum_sha256": digest, "visibility": visibility, "status": "active", "version": 1,
             "variant_of": None, "created_by": actor, "created_at": self.now(), "deleted_at": None}
        self.records[aid] = r
        if idem_key:
            self.idem[(sid, idem_key)] = (aid, digest)
        self.audit.append({"actor_id": actor, "site_id": sid, "action": "media.upload",
                           "asset_id": aid, "result": "ok", "at": self.now()})
        return self._view(r)

    def upload_batch(self, actor, sid, files, visibility="private"):
        if len(files) > MAX_BATCH:
            raise MediaError(413, "batch_too_large")
        return [self.upload(actor, sid, *f, visibility=visibility) for f in files]

    def get(self, actor, sid, aid):
        return self._view(self._find(actor, sid, aid))

    def _sign(self, op, sid, aid, exp):
        msg = ("%s:%s:%s:%s" % (op, sid, aid, exp)).encode()
        return hmac.new(self.signing_key, msg, hashlib.sha256).hexdigest()[:32]

    def download_url(self, actor, sid, aid, ttl=TTL):
        r = self._find(actor, sid, aid)
        if r["visibility"] == "public":
            return {"url": "/media/public/%s" % aid, "expires_at": None}
        if ttl <= 0 or ttl > MAX_TTL:
            raise MediaError(422, "invalid_ttl")
        exp = int(self.now()) + int(ttl)
        return {"url": "/media/private/%s?exp=%d&sig=%s" % (aid, exp, self._sign("get", sid, aid, exp)), "expires_at": exp}

    def verify_url(self, sid, aid, op, exp, sig):
        try:
            exp = int(exp)
        except (TypeError, ValueError):
            return False
        if op != "get" or exp < int(self.now()) or not hmac.compare_digest(sig or "", self._sign(op, sid, aid, exp)):
            return False
        r = self.records.get(aid)
        return bool(r and r["site_id"] == sid and r["status"] in LIVE and r["storage_key"].startswith("sites/%s/" % sid))

    def delete(self, actor, sid, aid, physical=False):
        role = self.memberships(actor, sid)
        if role not in ("owner", "editor"):
            raise MediaError(403, "forbidden")
        r = self.records.get(aid)
        if not r or r["site_id"] != sid or r["status"] == "deleted":
            raise MediaError(404, "not_found")
        if physical and role != "owner":
            raise MediaError(403, "forbidden")
        if physical:
            self.store.delete(r["storage_key"])
        r["status"], r["deleted_at"] = "deleted", self.now()
        self.audit.append({"actor_id": actor, "site_id": sid, "action": "media.delete",
                           "asset_id": aid, "result": "ok", "at": self.now()})
        return {"id": aid, "status": "deleted"}

    def cleanup_orphans(self, max_age=86400):
        cut, n = self.now() - max_age, 0
        for r in self.records.values():
            if r["status"] in ("pending", "quarantined") and r["created_at"] <= cut:
                self.store.delete(r["storage_key"])
                r["status"], r["deleted_at"] = "deleted", self.now()
                n += 1
        return n

    def export_manifest(self, actor, sid):
        self._role(actor, sid, ("owner",))
        items = [{k: r[k] for k in ("id", "storage_key", "mime_type", "size_bytes", "checksum_sha256",
                                     "visibility", "version", "variant_of")}
                 for r in self.records.values() if r["site_id"] == sid and r["status"] != "deleted"]
        out = json.dumps({"schema_version": 1, "site_id": sid, "exported_at": self.now(), "media": items})
        if self.signing_key.decode(errors="ignore") in out or "sig=" in out:
            raise MediaError(500, "export_leak")
        return out

    @staticmethod
    def _view(r):
        return {k: v for k, v in r.items() if k not in ("storage_key", "deleted_at")}
