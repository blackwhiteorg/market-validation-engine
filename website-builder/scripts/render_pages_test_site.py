#!/usr/bin/env python3
"""Render a non-real (demo) corporate site with the website-builder renderer for GitHub Pages smoke tests.

Every output page MUST contain the demo banner (role="note") and <meta name="robots" content="noindex,nofollow">.
The script refuses to write output if any page misses those guards or looks like it contains contact PII.
No network, no secrets, no real customer data. Example:
    python3 website-builder/scripts/render_pages_test_site.py --output pages-test-site
"""
import argparse
import hashlib
import importlib.util
import json
import pathlib
import re
import sys
import tempfile

ROOT = pathlib.Path(__file__).resolve().parents[1]
RENDERER = ROOT / "renderer"
ROUTE_FILES = {
    "/": "index.html",
    "/services": "services/index.html",
    "/about": "about/index.html",
    "/contact": "contact/index.html",
    "/404": "404.html",
}
EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+\.[\w.-]+")
LONG_DIGITS_RE = re.compile(r"\b\d{10,}\b")


def _load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


cs = _load("content_schema", RENDERER / "content_schema.py")
tpl = _load("templates", RENDERER / "templates.py")


def demo_snapshot():
    """Static demo snapshot; the marker 'غیرواقعی' activates renderer demo banner + noindex,nofollow."""
    return {
        "schema_version": 1,
        "site_type": "corporate",
        "content": {
            "business": {
                "name": "کسب‌وکار آزمایشی (غیرواقعی)",
                "tagline": "نمونهٔ رندرشدهٔ سایت‌ساز برای آزمایش GitHub Pages",
                "description": "این یک سایت آزمایشی غیرواقعی است و هیچ ارتباطی با کسب‌وکار واقعی ندارد.",
                "contact": {},
            },
            "services": [
                {"slug": "demo-service-1", "title": "خدمت نمونه ۱ (غیرواقعی)", "summary": "توضیح نمایشی برای آزمایش رندر."},
                {"slug": "demo-service-2", "title": "خدمت نمونه ۲ (غیرواقعی)", "summary": "توضیح نمایشی برای آزمایش رندر."},
            ],
            "pages": {
                "home": {"title": "خانه", "copy": {}, "seo": {"title": "سایت آزمایشی غیرواقعی"}},
            },
        },
        "presentation": {
            "template_id": "corporate-v1",
            "template_version": 1,
            "tokens": {"primary": "#112233"},
            "pages": [{"id": "home", "path": "/", "sections": [
                {"id": "s_hero", "component": "hero", "variant": "centered",
                 "options": {"show_media": False}, "content_ref": "home.hero"},
            ]}],
        },
    }


def build(output):
    output = pathlib.Path(output)
    snapshot = cs.validate_snapshot(demo_snapshot())
    routes = tpl.render_site(snapshot)
    rendered = {}
    for route, rel in ROUTE_FILES.items():
        if route not in routes:
            raise SystemExit("missing route: " + route)
        html = routes[route]
        if 'role="note"' not in html or 'content="noindex,nofollow"' not in html:
            raise SystemExit("demo guard missing on " + route)
        if "غیرواقعی" not in html:
            raise SystemExit("demo marker missing on " + route)
        if EMAIL_RE.search(html) or LONG_DIGITS_RE.search(html):
            raise SystemExit("possible contact PII on " + route)
        rendered[rel] = html
    status_404, not_found = tpl.render_page(snapshot, "/no-such-page")
    if status_404 != 404 or 'content="noindex,nofollow"' not in not_found:
        raise SystemExit("404 rendering guard failed")
    manifest_files = {}
    for rel, html in sorted(rendered.items()):
        target = output / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(html, encoding="utf-8")
        manifest_files[rel] = {"bytes": len(html.encode("utf-8")),
                               "sha256": hashlib.sha256(html.encode("utf-8")).hexdigest()}
    manifest = {
        "demo": True,
        "non_real": True,
        "marker": "غیرواقعی",
        "robots": "noindex,nofollow",
        "routes": manifest_files,
        "entry": "index.html",
        "note": "Non-real rendered test site for GitHub Pages smoke test; publish under a subpath, never add CNAME.",
    }
    (output / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", help="Output directory (default: temporary directory; prints summary only)")
    args = parser.parse_args()
    if args.output:
        out = pathlib.Path(args.output)
    else:
        out = pathlib.Path(tempfile.mkdtemp(prefix="mve-pages-test-site-"))
    manifest = build(out)
    print(json.dumps({"ok": True, "output": str(out), "files": sorted(manifest["routes"]),
                      "bytes": sum(v["bytes"] for v in manifest["routes"].values())}, ensure_ascii=False))


if __name__ == "__main__":
    main()
