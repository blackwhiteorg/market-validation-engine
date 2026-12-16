"""Tenant-scoped portable site export package per docs/website-builder-portability.md."""
import hashlib, json, re, uuid
from datetime import datetime, timezone

FORMAT = "mve.site-package"
SUPPORTED = (1, 0)
ENTITIES = ("settings", "pages", "modules", "categories", "products", "orders", "order_items", "releases", "domains")
SENSITIVE = ("secret", "token", "password", "passwd", "api_key", "apikey", "private_key", "credential", "authorization", "cookie")
MEDIA_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")


class ExportError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def sha(data):
    return hashlib.sha256(data).hexdigest()


def canon(obj):
    return json.dumps(obj, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def clean_secrets(v):
    if isinstance(v, dict):
        return {k: clean_secrets(x) for k, x in v.items()
                if not any(s in str(k).lower() for s in SENSITIVE)}
    if isinstance(v, list):
        return [clean_secrets(x) for x in v]
    return v


def clean_name(name):
    name = re.sub(r"[\x00-\x1f\x7f]", "", (name or "").replace("\\", "/").split("/")[-1]).strip()
    return (name or "file")[:255]


def _rows(repo, name, site_id):
    return [r for r in repo.get(name, []) if isinstance(r, dict) and r.get("site_id") == site_id]


def export_site(repo, site_id, now=None, package_id=None):
    site = next((s for s in repo.get("sites", []) if s.get("id") == site_id or s.get("site_id") == site_id), None)
    if not site:
        raise ExportError("E-SCOPE")
    rows = {name: _rows(repo, name, site_id) for name in ENTITIES}
    for name in ("pages", "modules", "categories", "products", "orders", "order_items", "releases", "domains"):
        for r in rows[name]:
            if r.get("site_id") != site_id:
                raise ExportError("E-SCOPE")
    settings = [r for r in repo.get("settings", []) if r.get("site_id") == site_id]
    media_rows = _rows(repo, "media", site_id)
    media_ids = {m["media_id"] for m in media_rows}
    ids = {"category_id": {x.get("id") for x in rows["categories"]},
           "product_id": {x.get("id") for x in rows["products"]},
           "order_id": {x.get("id") for x in rows["orders"]},
           "media_id": media_ids, "parent_id": {x.get("id") for x in rows["categories"]}}
    for rows_ in rows.values():
        for r in rows_:
            for k, pool in ids.items():
                if r.get(k) is not None and r.get(k) not in pool:
                    raise ExportError("E-SCOPE")
            cj = r.get("content_json")
            if isinstance(cj, dict) and any(m not in media_ids for m in (cj.get("media_ids") or [])):
                raise ExportError("E-SCOPE")
    files = {}
    data = {
        "data/site.json": json.dumps({"site_id": site_id, "site_type": site.get("site_type", "corporate"),
                                      "name": site.get("name", ""), "public_slug": site.get("public_slug", ""),
                                      "status": site.get("status", "draft")}, ensure_ascii=False, indent=2).encode(),
        "data/settings.json": canon(clean_secrets(settings[0].get("settings_json", {}) if settings else {})),
        "media/media.json": canon([{"media_id": m["media_id"], "original_name": clean_name(m.get("original_name")),
                                    "mime_type": m.get("mime_type", ""), "size_bytes": len(m.get("data", b"")),
                                    "sha256": sha(m.get("data", b"")), "width": m.get("width"),
                                    "height": m.get("height")}
                                   for m in sorted(media_rows, key=lambda x: x["media_id"])]),
    }
    for name in ("pages", "modules", "categories", "products", "orders", "order_items", "releases", "domains"):
        lines = []
        for r in sorted(rows[name], key=lambda x: str(x.get("id", ""))):
            out = {k: v for k, v in r.items() if k not in ("data", "site_id")}
            for k in ("settings_json", "content_json", "data_json"):
                if k in out:
                    out[k] = clean_secrets(out[k])
            out["site_id"] = site_id
            lines.append(canon(out).decode("utf-8"))
        data["data/%s.ndjson" % name] = ("\n".join(lines) + ("\n" if lines else "")).encode()
    for m in sorted(media_rows, key=lambda x: x["media_id"]):
        mid = m["media_id"]
        if not isinstance(mid, str) or not MEDIA_RE.match(mid):
            raise ExportError("E-MEDIA")
        blob = m.get("data", b"")
        ext = {"image/png": "png", "image/jpeg": "jpg", "image/webp": "webp"}.get(m.get("mime_type"), "bin")
        data["media/%s/%s.%s" % (mid, sha(blob), ext)] = blob
    files.update(data)
    file_list = [{"path": p, "sha256": sha(files[p]), "bytes": len(files[p])} for p in sorted(files)]
    manifest = {
        "format": FORMAT,
        "schema_version": {"major": SUPPORTED[0], "minor": SUPPORTED[1]},
        "package_id": package_id or str(uuid.uuid4()),
        "exported_at": now or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "generator": {"name": "mve-site-export", "version": "1.0.0"},
        "site": {"site_id": site_id, "site_type": site.get("site_type", "corporate"),
                 "name": site.get("name", ""), "public_slug": site.get("public_slug", ""),
                 "status": site.get("status", "draft")},
        "scope": {"entities": ["site"] + [n for n in ENTITIES if rows[n]],
                  "orders_included": bool(rows["orders"]), "media_included": bool(media_rows)},
        "counts": {"site": 1, **{n: len(rows[n]) for n in ENTITIES},
                   "media": len(media_rows), "media_bytes": sum(len(m.get("data", b"")) for m in media_rows)},
        "files": file_list,
        "media": {"manifest": "media/media.json", "count": len(media_rows)},
    }
    manifest["manifest_sha256"] = sha(canon(manifest))
    mbytes = json.dumps(manifest, ensure_ascii=False, indent=2).encode("utf-8")
    return {"manifest": manifest, "manifest_json": mbytes, "files": files}


def verify_package(pkg):
    m = pkg.get("manifest") if isinstance(pkg, dict) else None
    files = pkg.get("files") if isinstance(pkg, dict) else None
    if not isinstance(m, dict) or not isinstance(files, dict) or m.get("format") != FORMAT:
        raise ExportError("E-MANIFEST")
    sv = m.get("schema_version")
    if not isinstance(sv, dict) or not isinstance(sv.get("major"), int) or not isinstance(sv.get("minor"), int):
        raise ExportError("E-VERSION")
    if sv["major"] != SUPPORTED[0] or sv["minor"] > SUPPORTED[1]:
        raise ExportError("E-VERSION")
    if m.get("manifest_sha256") != sha(canon({k: v for k, v in m.items() if k != "manifest_sha256"})):
        raise ExportError("E-MANIFEST")
    listed = {f["path"]: f for f in m.get("files", []) if isinstance(f, dict) and "path" in f}
    if set(listed) != set(files) or "manifest.json" in files:
        raise ExportError("E-MANIFEST")
    for path, meta in listed.items():
        blob = files[path]
        if meta.get("sha256") != sha(blob) or meta.get("bytes") != len(blob):
            raise ExportError("E-CHECKSUM")
        if path.startswith("/") or ".." in path.split("/"):
            raise ExportError("E-MANIFEST")
    sit = m.get("site", {}).get("site_id")
    media = json.loads(files["media/media.json"].decode("utf-8")) if "media/media.json" in files else []
    mids = {}
    for item in media:
        mid = item.get("media_id")
        if mid in mids:
            raise ExportError("E-MEDIA")
        mids[mid] = item
    for path, blob in files.items():
        if path.startswith("media/") and path != "media/media.json":
            mid = path.split("/")[1]
            if mid not in mids or mids[mid].get("sha256") != sha(blob):
                raise ExportError("E-MEDIA")
    for path, blob in files.items():
        if path.startswith("data/") and path.endswith(".ndjson"):
            for line in blob.decode("utf-8").splitlines():
                if line.strip():
                    row = json.loads(line)
                    if row.get("site_id") != sit:
                        raise ExportError("E-SCOPE")
                    for mid in (row.get("content_json") or {}).get("media_ids", []) or []:
                        if mid not in mids:
                            raise ExportError("E-SCOPE")
    return m
