"""Site-scoped backup/restore with integrity checks, retention and secure erase."""
import hashlib, json, re, uuid
from datetime import datetime, timezone

FORMAT = "mve.backup"
VERSION = 1
SENSITIVE = ("secret", "token", "password", "passwd", "api_key", "apikey", "private_key", "credential", "authorization", "cookie")
SID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


class BackupError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def sha(b):
    return hashlib.sha256(b).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def clean(v):
    if isinstance(v, dict):
        return {k: clean(x) for k, x in v.items() if not any(s in str(k).lower() for s in SENSITIVE)}
    if isinstance(v, list):
        return [clean(x) for x in v]
    return v


def _safe_sid(sid):
    if not isinstance(sid, str) or not SID_RE.match(sid):
        raise BackupError("B-SCOPE")
    return sid


def create_backup(store, site_ids, now=None, retention_days=30, backup_id=None):
    ts = now if now is not None else datetime.now(timezone.utc).timestamp()
    files = {}
    for sid in sorted(_safe_sid(s) for s in site_ids):
        site = store.get("sites", {}).get(sid)
        if not isinstance(site, dict):
            raise BackupError("B-SCOPE")
        payload = clean({k: v for k, v in site.items() if k not in ("secrets", "credentials")})
        files["tenant/%s/site.json" % sid] = canon(payload)
        media = store.get("media", {}).get(sid, {})
        for mid in sorted(media):
            if not SID_RE.match(mid):
                raise BackupError("B-SCOPE")
            files["tenant/%s/media/%s" % (sid, mid)] = bytes(media[mid])
        files["tenant/%s/media.json" % sid] = canon(sorted(media))
    listing = [{"path": p, "site_id": p.split("/")[1], "sha256": sha(files[p]), "bytes": len(files[p])}
               for p in sorted(files)]
    manifest = {
        "format": FORMAT, "schema_version": VERSION,
        "backup_id": backup_id or str(uuid.uuid4()),
        "created_at": float(ts), "retention_days": int(retention_days),
        "expires_at": float(ts) + int(retention_days) * 86400,
        "site_ids": sorted(_safe_sid(s) for s in site_ids),
        "files": listing, "counts": {"sites": len(site_ids), "files": len(files), "bytes": sum(len(b) for b in files.values())},
    }
    manifest["manifest_sha256"] = sha(canon(manifest))
    return {"manifest": manifest, "files": files, "erased": False}


def verify_backup(backup):
    if not isinstance(backup, dict) or backup.get("erased"):
        raise BackupError("B-MANIFEST")
    m, files = backup.get("manifest"), backup.get("files")
    if not isinstance(m, dict) or not isinstance(files, dict) or m.get("format") != FORMAT:
        raise BackupError("B-MANIFEST")
    if m.get("schema_version") != VERSION:
        raise BackupError("B-VERSION")
    if m.get("manifest_sha256") != sha(canon({k: v for k, v in m.items() if k != "manifest_sha256"})):
        raise BackupError("B-MANIFEST")
    listing = {f["path"]: f for f in m.get("files", []) if isinstance(f, dict) and "path" in f}
    if set(listing) != set(files):
        raise BackupError("B-MANIFEST")
    for path, blob in files.items():
        meta = listing[path]
        parts = path.split("/")
        if ".." in parts or path.startswith("/") or len(parts) < 3 or parts[0] != "tenant":
            raise BackupError("B-SCOPE")
        sid = parts[1]
        if meta.get("site_id") != sid or sid not in m.get("site_ids", []):
            raise BackupError("B-SCOPE")
        if meta.get("sha256") != sha(blob) or meta.get("bytes") != len(blob):
            raise BackupError("B-CHECKSUM")
        blob_text = blob.decode("utf-8", errors="ignore")
        for s in SENSITIVE:
            if '"%s' % s in blob_text.lower():
                raise BackupError("B-SECRET")
    return m


def restore_backup(backup, target_sites=None):
    m = verify_backup(backup)
    wanted = set(target_sites) if target_sites is not None else set(m["site_ids"])
    restored = {"sites": {}, "media": {}, "report": {"backup_id": m["backup_id"], "sites": [], "files": 0, "bytes": 0}}
    for sid in sorted(wanted):
        if sid not in m["site_ids"]:
            raise BackupError("B-SCOPE")
        prefix = "tenant/%s/" % sid
        site_blob = backup["files"].get(prefix + "site.json")
        if site_blob is None:
            raise BackupError("B-SCOPE")
        site = json.loads(site_blob.decode("utf-8"))
        mids = json.loads(backup["files"][prefix + "media.json"].decode("utf-8"))
        media = {}
        for mid in mids:
            blob = backup["files"].get(prefix + "media/" + mid)
            if blob is None:
                raise BackupError("B-SCOPE")
            media[mid] = blob
        for kind in ("pages", "products", "categories", "orders", "order_items", "releases"):
            for row in site.get(kind, []) or []:
                if row.get("site_id") != sid:
                    raise BackupError("B-SCOPE")
                cj = row.get("content_json") or {}
                for ref in cj.get("media_ids", []) or []:
                    if ref not in media:
                        raise BackupError("B-SCOPE")
                for ref in row.get("media_ids", []) or []:
                    if ref not in media:
                        raise BackupError("B-SCOPE")
        restored["sites"][sid] = site
        restored["media"][sid] = media
        restored["report"]["sites"].append(sid)
        restored["report"]["files"] += 2 + len(media)
        restored["report"]["bytes"] += len(site_blob) + len(backup["files"][prefix + "media.json"]) + sum(len(b) for b in media.values())
    return restored


def secure_erase(backup):
    """Overwrite every file buffer with zeros, then drop references; returns erase certificate."""
    m = backup["manifest"]
    count = total = 0
    for path, blob in list(backup["files"].items()):
        if isinstance(blob, bytearray):
            for i in range(len(blob)):
                blob[i] = 0
        backup["files"][path] = b""
        count += 1
        total += len(blob)
    backup["files"].clear()
    backup["erased"] = True
    return {"backup_id": m["backup_id"], "erased_files": count, "erased_bytes": total, "erased_at": m["created_at"]}


def apply_retention(backups, now, days=30, keep_last=2):
    """Delete expired backups (keep the newest keep_last), erasing content securely."""
    ordered = sorted(backups.items(), key=lambda kv: kv[1]["manifest"]["created_at"], reverse=True)
    protected = {bid for bid, _ in ordered[:max(0, keep_last)]}
    removed, certificates = [], []
    for bid, b in ordered:
        if bid in protected or b.get("erased"):
            continue
        m = b["manifest"]
        if float(now) <= m["created_at"] + min(int(days), int(m.get("retention_days", days))) * 86400:
            continue
        certificates.append(secure_erase(b))
        removed.append(bid)
    return {"removed": sorted(removed), "certificates": certificates}
