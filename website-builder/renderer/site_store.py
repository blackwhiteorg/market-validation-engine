"""Render public site files into sites/<site_ref>/ for GitHub Pages (ADR 0003).

Root-absolute renderer links become relative links so sites work under the
Pages prefix; private customer data is refused before and after rendering.
"""
import json
import os
import posixpath
import re
import shutil
import sys
import uuid
from urllib.parse import urlsplit, urlunsplit

try:
    from . import content_schema as cs
    from . import templates
except ImportError:  # loaded as a standalone module (tests/CLI)
    import content_schema as cs
    import templates

SITE_REF_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}$")
SEGMENT_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,63}$")
EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(r"(?<![\d-])(?:\+98|0098|0)9\d{9}(?!\d)|(?<![\d-])0\d{2,3}[- ]?\d{7,8}(?!\d)")
SECRET_RE = re.compile(
    r"(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9]{16,}"
    r"|-----BEGIN [A-Z ]*PRIVATE KEY-----"
    r"|(?:secret|token|password|passwd|api[_-]?key|private[_-]?key|credential|authorization|cookie)\s*[:=])",
    re.I,
)
PRIVATE_KEY_WORDS = ("secret", "token", "password", "passwd", "api_key", "apikey",
                     "private_key", "credential", "authorization", "cookie")
LINK_RE = re.compile(r'\b(href|action|src)="(/[^"]*)"')
CLIENT_ASSET = "assets/public-form-client.js"
CLIENT_SRC = os.path.join(os.path.dirname(__file__), "public-form-client.js")
with open(CLIENT_SRC, "r", encoding="utf-8") as _client_handle:
    CLIENT_JS = _client_handle.read()
PAGES_ORIGIN = "https://blackwhiteorg.github.io"
PAGES_BASE = "/market-validation-engine/"


class SiteStoreError(Exception):
    def __init__(self, code):
        super().__init__(code)
        self.code = code


def validate_site_ref(site_ref):
    if not isinstance(site_ref, str) or not SITE_REF_RE.match(site_ref):
        raise SiteStoreError("invalid_site_ref")
    return site_ref


def public_site_path(site_ref):
    return "sites/%s/" % validate_site_ref(site_ref)


def public_site_url(site_ref, origin=PAGES_ORIGIN, base_path=PAGES_BASE):
    ref = validate_site_ref(site_ref)
    return origin.rstrip("/") + "/" + base_path.strip("/") + "/sites/" + ref + "/"


def route_to_file(path):
    """Map a renderer route to a file path relative to the site directory."""
    if path == "/":
        return "index.html"
    if path == "/404":
        return "404.html"
    if not isinstance(path, str) or not path.startswith("/"):
        return None
    segments = path.strip("/").split("/")
    if not segments or any(not SEGMENT_RE.match(s) for s in segments):
        return None
    return "/".join(segments) + "/index.html"


def _relative_link(href, page_file):
    parts = urlsplit(href)
    if not parts.path.startswith("/") or parts.path.startswith("//"):
        return href
    if parts.path == "/" + CLIENT_ASSET:
        target = CLIENT_ASSET
    else:
        target = route_to_file(parts.path)
    if target is None:
        raise SiteStoreError("unsafe_link")
    base = posixpath.dirname(page_file) or "."
    rel = posixpath.relpath(target, base)
    return urlunsplit(("", "", rel, parts.query, parts.fragment))


def _rewrite_links(html, page_file):
    return LINK_RE.sub(lambda m: '%s="%s"' % (m.group(1), _relative_link(m.group(2), page_file)), html)


def _scan(value, found):
    if isinstance(value, dict):
        for key, item in value.items():
            words = "".join(ch if ch.isalnum() else "_" for ch in str(key)).lower()
            if any(w in words for w in PRIVATE_KEY_WORDS):
                found.add("secret_key")
            _scan(item, found)
    elif isinstance(value, list):
        for item in value:
            _scan(item, found)
    elif isinstance(value, str):
        if EMAIL_RE.search(value):
            found.add("email")
        if PHONE_RE.search(value):
            found.add("phone")
        if SECRET_RE.search(value):
            found.add("secret")


def assert_public_snapshot(snapshot):
    """Reject private/customer data before any HTML is rendered."""
    snap = cs.validate_snapshot(snapshot)
    content = snap["content"]
    found = set()
    if content.get("order_request"):
        found.add("order_request")
    _scan(content, found)
    if found:
        raise SiteStoreError("private_data:" + ",".join(sorted(found)))
    return snap


def assert_public_files(files):
    """Defense in depth: scan generated files for leaked private data."""
    for rel, text in files.items():
        if rel == CLIENT_ASSET and text == CLIENT_JS:
            continue
        if EMAIL_RE.search(text):
            raise SiteStoreError("leaked_email:" + rel)
        if PHONE_RE.search(text):
            raise SiteStoreError("leaked_phone:" + rel)
        if SECRET_RE.search(text):
            raise SiteStoreError("leaked_secret:" + rel)


def render_site_files(snapshot, site_ref=None):
    """Return {relative file path: HTML} for one site with relative links."""
    if site_ref is not None:
        validate_site_ref(site_ref)
    assert_public_snapshot(snapshot)
    routes = templates.render_site(snapshot, site_ref=site_ref)
    files = {}
    for route in sorted(routes):
        rel = route_to_file(route)
        if rel is None:
            raise SiteStoreError("unsafe_route")
        if rel in files:
            raise SiteStoreError("route_collision")
        files[rel] = _rewrite_links(routes[route], rel)
    if any('src="/' + CLIENT_ASSET + '"' in html for html in routes.values()):
        files[CLIENT_ASSET] = CLIENT_JS
    if "index.html" not in files:
        raise SiteStoreError("missing_index")
    assert_public_files(files)
    return files


def write_site(sites_root, site_ref, snapshot):
    """Write one site into sites_root/<site_ref>/ without touching other sites.

    Files are staged in a temporary directory inside sites_root and swapped in;
    only the target site directory is replaced.
    """
    ref = validate_site_ref(site_ref)
    files = render_site_files(snapshot, ref)
    root = os.path.realpath(str(sites_root))
    os.makedirs(root, exist_ok=True)
    target = os.path.join(root, ref)
    if os.path.islink(target):
        raise SiteStoreError("symlink_target")
    staging = os.path.join(root, ".staging-%s-%s" % (ref, uuid.uuid4().hex[:8]))
    backup = None
    try:
        os.makedirs(staging, exist_ok=False)
        for rel, html in files.items():
            dest = os.path.join(staging, *rel.split("/"))
            os.makedirs(os.path.dirname(dest), exist_ok=True)
            with open(dest, "w", encoding="utf-8", newline="\n") as handle:
                handle.write(html)
        if os.path.exists(target):
            backup = target + ".old-" + uuid.uuid4().hex[:8]
            os.replace(target, backup)
        os.replace(staging, target)
    except Exception:
        shutil.rmtree(staging, ignore_errors=True)
        if backup and not os.path.exists(target):
            os.replace(backup, target)
        raise
    if backup:
        shutil.rmtree(backup, ignore_errors=True)
    return {
        "site_ref": ref,
        "path": public_site_path(ref),
        "files": sorted(files),
        "bytes": sum(len(html.encode("utf-8")) for html in files.values()),
    }


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if len(argv) != 3:
        print("usage: site_store.py <site_ref> <snapshot.json> <sites_root>", file=sys.stderr)
        return 2
    site_ref, snapshot_path, sites_root = argv
    with open(snapshot_path, "r", encoding="utf-8") as handle:
        snapshot = json.load(handle)
    print(json.dumps(write_site(sites_root, site_ref, snapshot), ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
