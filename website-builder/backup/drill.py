"""Restore drill and bucket verification for mve.backup packages."""
import argparse, hashlib, json, os, sys, time

FORMAT = "mve.backup"
VERSION = 1
PREFIX = "backups/"
SEN = ("secret", "token", "password", "passwd", "api_key", "apikey", "private_key", "credential", "authorization", "cookie")


class DrillError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def sha(b):
    return hashlib.sha256(b).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def _secret(v):
    if isinstance(v, dict):
        return any(any(s in str(k).lower() for s in SEN) or _secret(x) for k, x in v.items())
    return any(_secret(x) for x in v) if isinstance(v, list) else False


def _get(bucket, key):
    try:
        return bucket.get(key)
    except Exception:
        raise DrillError("D-MISSING")


def verify_bucket_backup(bucket, backup_id):
    base = PREFIX + backup_id + "/"
    try:
        m = json.loads(_get(bucket, base + "manifest.json").decode())
    except DrillError:
        raise
    except Exception:
        raise DrillError("D-MANIFEST")
    if not isinstance(m, dict) or m.get("format") != FORMAT or m.get("backup_id") != backup_id:
        raise DrillError("D-MANIFEST")
    if m.get("schema_version") != VERSION:
        raise DrillError("D-VERSION")
    if m.get("manifest_sha256") != sha(canon({k: v for k, v in m.items() if k != "manifest_sha256"})):
        raise DrillError("D-MANIFEST")
    sids, listed = m.get("site_ids") or [], m.get("files") or []
    paths = [f.get("path") for f in listed if isinstance(f, dict)]
    if len(paths) != len(listed) or len(set(paths)) != len(paths):
        raise DrillError("D-MANIFEST")
    files = {}
    for f in listed:
        p = f.get("path", "")
        parts = p.split("/")
        if ".." in parts or p.startswith("/") or len(parts) < 3 or parts[0] != "tenant" or f.get("site_id") != parts[1] or parts[1] not in sids:
            raise DrillError("D-SCOPE")
        blob = _get(bucket, base + p)
        if f.get("sha256") != sha(blob) or f.get("bytes") != len(blob):
            raise DrillError("D-CHECKSUM")
        if p.endswith(".json"):
            try:
                parsed = json.loads(blob.decode())
            except Exception:
                raise DrillError("D-MANIFEST")
            if _secret(parsed):
                raise DrillError("D-SECRET")
        files[p] = blob
    return m, files


def run_drill(bucket, backup_id, target_sites=None, now=None):
    t0 = time.perf_counter()
    m, files = verify_bucket_backup(bucket, backup_id)
    wanted = sorted(target_sites) if target_sites else sorted(m["site_ids"])
    restored, used = {}, 0
    for sid in wanted:
        if sid not in m["site_ids"] or "/" in sid or ".." in sid:
            raise DrillError("D-SCOPE")
        pre = "tenant/%s/" % sid
        sr, mr = files.get(pre + "site.json"), files.get(pre + "media.json")
        if sr is None or mr is None:
            raise DrillError("D-SCOPE")
        site, media = json.loads(sr.decode()), {}
        for mid in json.loads(mr.decode()):
            blob = files.get(pre + "media/" + mid)
            if blob is None:
                raise DrillError("D-SCOPE")
            media[mid] = blob
        for kind in ("pages", "products", "categories", "orders", "order_items", "releases"):
            for row in site.get(kind, []) or []:
                if row.get("site_id") != sid:
                    raise DrillError("D-SCOPE")
                refs = list(row.get("media_ids") or []) + list((row.get("content_json") or {}).get("media_ids") or [])
                if any(r not in media for r in refs):
                    raise DrillError("D-SCOPE")
        restored[sid] = {"site": site, "media": media}
        used += len(sr) + len(mr) + sum(len(b) for b in media.values())
    ts = time.time() if now is None else float(now)
    ev = {"backup_id": backup_id, "target_sites": wanted, "restored_sites": sorted(restored), "files": len(files),
          "restored_bytes": used, "checksum_matches": True, "tenant_isolated": True,
          "restore_ms": round((time.perf_counter() - t0) * 1000, 3),
          "rpo_seconds": max(0, round(ts - float(m.get("created_at", ts)), 3)), "status": "passed"}
    return {"restored": restored, "evidence": ev}


def seed_local_backup(bucket, backup_id="drill-demo", now_ts=1700000000.0):
    files = {}
    for sid in ("site-a", "site-b"):
        files["tenant/%s/site.json" % sid] = canon({
            "site_id": sid, "site_type": "shop", "name": "Synthetic", "public_slug": sid, "status": "published",
            "pages": [{"site_id": sid, "id": "p-" + sid, "slug": "home", "title": "Home", "content_json": {"media_ids": ["m-" + sid]}}]})
        files["tenant/%s/media.json" % sid] = canon(["m-" + sid])
        files["tenant/%s/media/m-%s" % (sid, sid)] = ("SYNTHETIC-PNG-" + sid[-1]).encode()
    listing = [{"path": p, "site_id": p.split("/")[1], "sha256": sha(files[p]), "bytes": len(files[p])} for p in sorted(files)]
    m = {"format": FORMAT, "schema_version": VERSION, "backup_id": backup_id, "created_at": float(now_ts),
         "site_ids": ["site-a", "site-b"], "files": listing}
    m["manifest_sha256"] = sha(canon(m))
    base = PREFIX + backup_id + "/"
    for p in sorted(files):
        bucket.put(base + p, files[p])
    bucket.put(base + "manifest.json", canon(m))
    return m


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--local"); ap.add_argument("--backup-id", default="drill-demo")
    ap.add_argument("--sites"); ap.add_argument("--demo", action="store_true")
    a = ap.parse_args(argv)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    try:
        if a.local:
            from r2_storage import LocalBucket
            b = LocalBucket(a.local)
        else:
            from r2_storage import R2Bucket
            b = R2Bucket.from_env()
        if a.demo:
            seed_local_backup(b, a.backup_id)
        sites = [s.strip() for s in a.sites.split(",") if s.strip()] if a.sites else None
        ev = run_drill(b, a.backup_id, sites)["evidence"]
    except Exception as e:
        print(json.dumps({"status": "failed", "error_code": getattr(e, "code", "E-DRILL")}))
        return 1
    print(json.dumps(ev, ensure_ascii=False, sort_keys=True))
    return 0


if __name__ == "__main__":
    sys.exit(main())
