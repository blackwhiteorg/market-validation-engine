"""Non-destructive preflight and evidence validation for the R2 staging restore drill."""
import argparse, hashlib, json, os, sys

ENV_NAMES = ("R2_ENDPOINT", "R2_BUCKET", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY")
PREFIX = "backups/_preflight/"
SENSITIVE = ("secret", "token", "password", "api_key", "private_key", "authorization", "cookie", "access_key", "bearer ")
REQUIRED = ("status", "backup_id", "restored_sites", "files", "restored_bytes",
            "checksum_matches", "tenant_isolated", "restore_ms", "rpo_seconds")


def sha(b):
    return hashlib.sha256(b).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def config_status(env=None):
    e = os.environ if env is None else env
    present = {n: bool(e.get(n)) for n in ENV_NAMES}
    return {"ready": all(present.values()), "present": present}


def probe_bucket(bucket, nonce=None):
    nonce = nonce or hashlib.sha256(os.urandom(16)).hexdigest()[:16]
    key = PREFIX + "probe-" + nonce
    payload = ("preflight:" + nonce).encode()
    out = {"write": False, "read": False, "checksum": False, "delete": False}
    try:
        bucket.put(key, payload)
        out["write"] = True
        got = bucket.get(key)
        out["read"] = True
        out["checksum"] = sha(got) == sha(payload)
        bucket.delete(key)
        out["delete"] = True
    except Exception as e:
        out["error_code"] = getattr(e, "code", "E-PROBE")
    out["ok"] = out["write"] and out["read"] and out["checksum"] and out["delete"]
    return out


def upload_backup(bucket, backup, backup_id=None):
    """Upload an mve.backup object ({manifest, files}) under backups/<backup_id>/; returns count."""
    m = backup["manifest"]
    bid = backup_id or m["backup_id"]
    base = "backups/" + bid + "/"
    count = 0
    for path in sorted(backup["files"]):
        blob = backup["files"][path]
        if not isinstance(blob, (bytes, bytearray)):
            raise ValueError("E-BACKUP")
        bucket.put(base + path, bytes(blob))
        count += 1
    bucket.put(base + "manifest.json", canon(m))
    return count + 1


def preflight(bucket, backup_id=None, env=None, nonce=None):
    cfg = config_status(env) if env is not None else None
    probe = probe_bucket(bucket, nonce)
    backup = None
    if backup_id:
        try:
            raw = bucket.get("backups/%s/manifest.json" % backup_id)
            m = json.loads(raw.decode("utf-8"))
            ok = isinstance(m, dict) and m.get("format") == "mve.backup" and m.get("backup_id") == backup_id and \
                m.get("manifest_sha256") == sha(canon({k: v for k, v in m.items() if k != "manifest_sha256"}))
            backup = {"found": True, "backup_id": backup_id, "format": m.get("format") if isinstance(m, dict) else None,
                      "manifest_sha256_ok": bool(ok)}
        except Exception as e:
            backup = {"found": False, "backup_id": backup_id, "error_code": getattr(e, "code", "E-BACKUP")}
    ready = probe["ok"] and (cfg is None or cfg["ready"]) and (backup is None or (backup["found"] and backup["manifest_sha256_ok"]))
    return {"ready": bool(ready), "config_env": cfg, "probe": probe, "backup": backup}


def validate_evidence(ev):
    if not isinstance(ev, dict):
        return {"valid": False, "problems": ["not_object"]}
    problems = ["missing:" + k for k in REQUIRED if k not in ev]
    if ev.get("status") != "passed":
        problems.append("status")
    if ev.get("checksum_matches") is not True:
        problems.append("checksum")
    if ev.get("tenant_isolated") is not True:
        problems.append("isolation")
    txt = json.dumps(ev, ensure_ascii=False).lower()
    problems += ["secret_like:" + s.strip() for s in SENSITIVE if s in txt]
    return {"valid": not problems, "problems": problems, "checked_keys": len(REQUIRED)}


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--backup-id")
    ap.add_argument("--evidence")
    a = ap.parse_args(argv)
    if a.evidence:
        try:
            with open(a.evidence, encoding="utf-8") as fh:
                res = validate_evidence(json.load(fh))
        except Exception:
            res = {"valid": False, "problems": ["unreadable"]}
        print(json.dumps(res, sort_keys=True))
        return 0 if res["valid"] else 1
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    try:
        from r2_storage import R2Bucket
        cfg = config_status()
        if not cfg["ready"]:
            print(json.dumps({"ready": False, "config_env": cfg, "error_code": "E-CONFIG"}, sort_keys=True))
            return 1
        res = preflight(R2Bucket.from_env(), a.backup_id, os.environ)
    except Exception as e:
        res = {"ready": False, "error_code": getattr(e, "code", "E-PREFLIGHT")}
    print(json.dumps(res, sort_keys=True))
    return 0 if res.get("ready") else 1


if __name__ == "__main__":
    sys.exit(main())
