"""Import/restore of mve.site-package."""
import hashlib, json, re, uuid
from datetime import datetime, timezone

FORMAT = "mve.site-package"
SUPPORTED = (1, 0)
ENTITY_FILES = ("pages", "modules", "categories", "products", "orders", "order_items", "releases", "domains")
SENSITIVE = ("secret", "token", "password", "passwd", "api_key", "apikey", "private_key", "credential", "authorization", "cookie")
SID_RE = re.compile(r"^[a-zA-Z0-9_-]{1,64}$")
REF_KEYS = ("parent_id", "category_id", "product_id", "order_id", "media_id")


class ImportError_(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def sha(b):
    return hashlib.sha256(b).hexdigest()


def canon(o):
    return json.dumps(o, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode("utf-8")


def _find_secret(v):
    if isinstance(v, dict):
        return any(any(s in str(k).lower() for s in SENSITIVE) or _find_secret(x) for k, x in v.items())
    return any(_find_secret(x) for x in v) if isinstance(v, list) else False


def verify_package(pkg):
    m = pkg.get("manifest") if isinstance(pkg, dict) else None
    files = pkg.get("files") if isinstance(pkg, dict) else None
    if not isinstance(m, dict) or not isinstance(files, dict) or m.get("format") != FORMAT:
        raise ImportError_("E-MANIFEST")
    sv = m.get("schema_version")
    if not isinstance(sv, dict) or not isinstance(sv.get("major"), int) or not isinstance(sv.get("minor"), int):
        raise ImportError_("E-VERSION")
    if sv["major"] != SUPPORTED[0] or sv["minor"] > SUPPORTED[1]:
        raise ImportError_("E-VERSION")
    if m.get("manifest_sha256") != sha(canon({k: v for k, v in m.items() if k != "manifest_sha256"})):
        raise ImportError_("E-MANIFEST")
    rows_m = m.get("files", [])
    listed = {f["path"]: f for f in rows_m if isinstance(f, dict) and "path" in f}
    if set(listed) != set(files) or "manifest.json" in files or len(listed) != len(rows_m):
        raise ImportError_("E-MANIFEST")
    for path, meta in listed.items():
        blob = files[path]
        if path.startswith("/") or ".." in path.split("/") or "\\" in path:
            raise ImportError_("E-MANIFEST")
        if meta.get("sha256") != sha(blob) or meta.get("bytes") != len(blob):
            raise ImportError_("E-CHECKSUM")
    sid = (m.get("site") or {}).get("site_id")
    if not isinstance(sid, str) or not SID_RE.match(sid):
        raise ImportError_("E-SCOPE")
    if "data/site.json" not in files or "media/media.json" not in files:
        raise ImportError_("E-MANIFEST")
    media = _load_media(files, sid)
    for name in ENTITY_FILES:
        for row in _read_rows(files, name):
            if row.get("site_id") != sid:
                raise ImportError_("E-SCOPE")
            if _find_secret(row):
                raise ImportError_("E-SECRET")
            cj = row.get("content_json")
            if isinstance(cj, dict) and any(x not in media for x in (cj.get("media_ids") or [])):
                raise ImportError_("E-SCOPE")
            if row.get("media_id") is not None and row["media_id"] not in media:
                raise ImportError_("E-SCOPE")
    settings = json.loads(files["data/settings.json"].decode("utf-8")) if "data/settings.json" in files else {}
    if _find_secret(settings):
        raise ImportError_("E-SECRET")
    site = json.loads(files["data/site.json"].decode("utf-8"))
    if not isinstance(site, dict):
        raise ImportError_("E-MANIFEST")
    return {"source_site_id": sid, "site": site, "settings": settings, "media": media}


def _read_rows(files, name):
    blob = files.get("data/%s.ndjson" % name)
    if not blob:
        return []
    rows = []
    for line in blob.decode("utf-8").splitlines():
        if line.strip():
            try:
                row = json.loads(line)
            except ValueError:
                raise ImportError_("E-MANIFEST")
            if not isinstance(row, dict):
                raise ImportError_("E-MANIFEST")
            rows.append(row)
    return rows


def _load_media(files, sid):
    try:
        items = json.loads(files["media/media.json"].decode("utf-8"))
    except ValueError:
        raise ImportError_("E-MEDIA")
    if not isinstance(items, list):
        raise ImportError_("E-MEDIA")
    out = {}
    for item in items:
        mid = item.get("media_id") if isinstance(item, dict) else None
        if not isinstance(mid, str) or mid in out:
            raise ImportError_("E-MEDIA")
        prefix = "media/%s/" % mid
        paths = [p for p in files if p.startswith(prefix) and p != "media/media.json"]
        if len(paths) != 1:
            raise ImportError_("E-MEDIA")
        blob = files[paths[0]]
        if item.get("sha256") != sha(blob) or item.get("size_bytes") != len(blob):
            raise ImportError_("E-MEDIA")
        out[mid] = {"meta": dict(item), "data": blob}
    if any(p.startswith("media/") and p != "media/media.json" and p.split("/")[1] not in out for p in files):
        raise ImportError_("E-MEDIA")
    return out


def import_package(pkg, store, target_site_id, regenerate_ids=False, now=None):
    v = verify_package(pkg)
    if not isinstance(target_site_id, str) or not SID_RE.match(target_site_id):
        raise ImportError_("E-SCOPE")
    source = v["source_site_id"]
    sites = store.setdefault("sites", {})
    if target_site_id in sites:
        raise ImportError_("E-SCOPE")
    fresh, idmap = regenerate_ids or target_site_id != source, {}

    def new_id(kind, old):
        if not fresh or old is None:
            return old
        if old not in idmap:
            idmap[old] = "%s-%s" % (kind[:3], uuid.uuid4().hex[:16])
        return idmap[old]

    rows_out = {}
    for name in ENTITY_FILES:
        rows_out[name] = []
        for row in _read_rows(pkg["files"], name):
            r = json.loads(json.dumps(row))
            r["id"] = new_id(name, r.get("id"))
            rows_out[name].append(r)
    media_out = {}
    for mid, item in v["media"].items():
        nid = mid if not fresh else uuid.uuid4().hex
        idmap[mid] = nid
        meta = dict(item["meta"])
        meta["media_id"] = nid
        meta["storage_key"] = "tenant/%s/media/%s/%s" % (target_site_id, nid, meta.get("sha256", sha(item["data"])))
        media_out[nid] = {"meta": meta, "data": item["data"]}
    for name in ENTITY_FILES:
        for r in rows_out[name]:
            r["site_id"] = target_site_id
            for k in REF_KEYS:
                if r.get(k) is not None:
                    r[k] = idmap.get(r[k], r[k])
            for k in ("content_json", "data_json"):
                val = r.get(k)
                if isinstance(val, dict):
                    if val.get("media_ids"):
                        val["media_ids"] = [idmap.get(x, x) for x in val["media_ids"]]
                    if val.get("media_asset_id") is not None:
                        val["media_asset_id"] = idmap.get(val["media_asset_id"], val["media_asset_id"])
    rows_by_id = {r.get("id"): r for rows in rows_out.values() for r in rows}
    for name in ENTITY_FILES:
        for r in rows_out[name]:
            for k in REF_KEYS:
                val = r.get(k)
                if val is not None:
                    pool = media_out if k == "media_id" else rows_by_id
                    if val not in pool:
                        raise ImportError_("E-SCOPE")
    site = {**v["site"], "id": target_site_id, "site_id": target_site_id}
    sites[target_site_id] = {"site": site, "settings": {"site_id": target_site_id, "settings_json": v["settings"]}, **rows_out}
    mstore = store.setdefault("media", {})
    mstore[target_site_id] = {mid: item["data"] for mid, item in media_out.items()}
    mstore[target_site_id + ":meta"] = {mid: item["meta"] for mid, item in media_out.items()}
    counts = {name: len(rows_out[name]) for name in ENTITY_FILES}
    counts["media"] = len(media_out)
    return {
        "store": store,
        "report": {
            "source_site_id": source, "target_site_id": target_site_id,
            "imported_at": now or datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "counts": counts, "regenerated_ids": fresh, "id_map": idmap,
            "media_storage_keys": sorted(m["meta"]["storage_key"] for m in media_out.values()),
        },
    }
