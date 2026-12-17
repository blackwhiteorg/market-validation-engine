import pathlib
import re
import unittest
from html.parser import HTMLParser
from urllib.parse import unquote, urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[1]
SITES = ROOT / "sites"
DEMO_SITES = ("demo-corporate", "demo-catalog", "demo-shop")
VECTOR_TAGS = {"form", "input", "textarea", "select"}

EMAIL_RE = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
PHONE_RE = re.compile(
    r"(?<![\d-])(?:\+98|0098|0)9\d{9}(?!\d)|(?<![\d-])0\d{2,3}[- ]?\d{7,8}(?!\d)"
)


class PageParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.links = []
        self.ids = set()
        self.names = set()
        self.form_tags = []
        self.robots = []

    def handle_starttag(self, tag, attrs):
        attrs = {key.lower(): (value or "") for key, value in attrs}
        line, _column = self.getpos()
        if "id" in attrs:
            self.ids.add(attrs["id"])
        if tag == "a" and "name" in attrs:
            self.names.add(attrs["name"])
        if "href" in attrs:
            self.links.append((line, attrs["href"]))
        if tag in VECTOR_TAGS:
            self.form_tags.append((line, tag))
        if tag == "meta" and attrs.get("name", "").lower() == "robots":
            self.robots.append(attrs.get("content", ""))


def load_demo_pages():
    pages = {}
    site_roots = {}
    for site in DEMO_SITES:
        root = (SITES / site).resolve()
        site_roots[site] = root
        for page in sorted(root.rglob("*.html")):
            parser = PageParser()
            parser.feed(page.read_text(encoding="utf-8"))
            parser.close()
            pages[page.resolve()] = parser
    return pages, site_roots


def check_href(page_file, href, pages, site_roots):
    href = href.strip()
    if not href:
        return None
    parts = urlsplit(href)
    if parts.scheme or parts.netloc:
        return None
    path = unquote(parts.path)
    if path.startswith("/"):
        return "root-relative link does not work under the site path: " + href
    target = (page_file.parent / path).resolve() if path else page_file
    site_root = next(
        (root for root in site_roots.values() if target == root or root in target.parents),
        None,
    )
    if site_root is None:
        return "link escapes its site directory: " + href
    if path.endswith("/") or target.is_dir():
        target = target / "index.html"
    if not target.is_file():
        return "missing target file for %s: %s" % (href, target.relative_to(ROOT))
    fragment = unquote(parts.fragment)
    if fragment:
        parser = pages.get(target)
        if parser is None:
            return "fragment target is not an HTML file: " + href
        if fragment not in parser.ids and fragment not in parser.names:
            return "missing fragment #%s in %s" % (fragment, target.relative_to(ROOT))
    return None


class DemoSiteLinksTest(unittest.TestCase):
    maxDiff = None

    @classmethod
    def setUpClass(cls):
        cls.pages, cls.site_roots = load_demo_pages()

    def test_expected_demo_sites_exist(self):
        for site in DEMO_SITES:
            self.assertTrue((SITES / site / "index.html").is_file(), site)

    def test_no_broken_internal_links_or_fragments(self):
        failures = []
        for page_file, parser in self.pages.items():
            for line, href in parser.links:
                problem = check_href(page_file, href, self.pages, self.site_roots)
                if problem:
                    failures.append(
                        "%s:%s: %s" % (page_file.relative_to(ROOT), line, problem)
                    )
        self.assertEqual([], failures, "Broken internal links:\n" + "\n".join(failures))

    def test_demo_safety_meta_and_no_contact_collection(self):
        for page_file, parser in self.pages.items():
            rel = page_file.relative_to(ROOT)
            text = page_file.read_text(encoding="utf-8")
            robots = "".join(parser.robots).replace(" ", "").lower()
            self.assertIn("noindex,nofollow", robots, rel)
            self.assertEqual([], parser.form_tags, "unexpected form tags in " + str(rel))
            self.assertNotIn("order_request", text, rel)
            self.assertNotIn("mailto:", text.lower(), rel)
            self.assertNotIn("tel:", text.lower(), rel)
            self.assertIsNone(EMAIL_RE.search(text), "email found in " + str(rel))
            self.assertIsNone(PHONE_RE.search(text), "phone found in " + str(rel))


if __name__ == "__main__":
    unittest.main()
