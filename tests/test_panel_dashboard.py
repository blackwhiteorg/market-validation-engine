import pathlib
import re
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
HTML = (ROOT / "website-builder/panel/dashboard.html").read_text(encoding="utf-8")
JS = (ROOT / "website-builder/panel/dashboard.js").read_text(encoding="utf-8")


class DashboardPanelTest(unittest.TestCase):
    def test_rtl_mobile_first_and_responsive(self):
        self.assertIn('lang="fa" dir="rtl"', HTML)
        self.assertIn('name="viewport"', HTML)
        self.assertIn("grid-template-columns:1fr", HTML)
        self.assertIn("@media(min-width:720px)", HTML)
        self.assertIn("@media(min-width:1000px)", HTML)
        self.assertIn("min-height:44px", HTML)

    def test_real_api_session_and_no_fake_data(self):
        self.assertIn('credentials: "omit"', JS)
        self.assertIn('"/sites?page="', JS)
        self.assertIn("MVEAuth.apiHeaders", JS)
        self.assertIn("supabase-auth.js", JS)
        self.assertNotIn("X-CSRF-Token", JS)
        self.assertNotIn("document.cookie", JS)
        self.assertNotIn("localStorage", JS)
        self.assertNotIn("sessionStorage", JS)
        for word in ("GitHub", "Supabase", "Issue", "Agent", "MOCK", "mockSites", "sampleSites"):
            self.assertNotIn(word, HTML + JS)
        for fake in ("تست", "نمونه", "۱۲", "۱۲۳"):
            self.assertNotIn(fake, HTML)
        self.assertNotRegex(JS, r"(?i)(fake|demo|sample)(data|Sites|List)")

    def test_states_pagination_and_error_mapping(self):
        for state_id in ('id="loading"', 'id="empty"', 'id="list-wrap"', 'id="cd"', 'id="cd-retry"'):
            self.assertIn(state_id, HTML)
        self.assertIn("در حال بارگذاری", HTML)
        self.assertIn("هنوز سایتی نساخته‌اید", HTML)
        self.assertIn("تلاش دوباره", HTML)
        for code in ("401", "403", "404", "429", "422"):
            self.assertIn("status === " + code, JS)
        self.assertIn("PER_PAGE = 12", JS)
        self.assertIn("total_pages", JS)

    def test_ownership_from_session_only_and_safe_rendering(self):
        self.assertNotIn("user_id", JS)
        self.assertNotIn("member", JS.lower())
        self.assertNotRegex(JS, r"fetch\([^)]*\?id=")
        self.assertNotIn("innerHTML", JS)
        self.assertIn("textContent", JS)
        self.assertIn("encodeURIComponent(s.id)", JS)
        self.assertRegex(JS, r"/sites\?page=")
        self.assertNotRegex(JS, r"/sites/")

    def test_dashboard_readme_documents_endpoint(self):
        readme = (ROOT / "website-builder/panel/README.md").read_text(encoding="utf-8")
        self.assertIn("/sites", readme)
        self.assertIn("dashboard.html", readme)


if __name__ == "__main__":
    unittest.main()
