import pathlib
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[1]
HTML = (ROOT / "website-builder/panel/leads.html").read_text(encoding="utf-8")
JS = (ROOT / "website-builder/panel/leads.js").read_text(encoding="utf-8")
DASH = (ROOT / "website-builder/panel/dashboard.js").read_text(encoding="utf-8")


class LeadsPanelTest(unittest.TestCase):
    def test_rtl_mobile_first_and_persian_states(self):
        self.assertIn('lang="fa" dir="rtl"', HTML)
        self.assertIn('name="viewport"', HTML)
        self.assertIn("grid-template-columns:1fr", HTML)
        self.assertIn("@media(min-width:720px)", HTML)
        self.assertIn("min-height:44px", HTML)
        for state_id in ('id="loading"', 'id="empty"', 'id="error-view"', 'id="list-wrap"', 'id="retry"'):
            self.assertIn(state_id, HTML)
        self.assertIn("در حال بارگذاری سرنخ‌ها", HTML)
        self.assertIn("هنوز سرنخی ثبت نشده است", HTML)
        self.assertIn("تلاش دوباره", HTML)

    def test_safe_authenticated_api_and_no_secrets_or_csrf(self):
        self.assertIn("MVEAuth.apiHeaders", JS)
        self.assertIn('credentials: "omit"', JS)
        self.assertIn("/leads", JS)
        self.assertIn("/sites/", JS)
        self.assertIn("status", JS)
        for bad in ("services_role", "service_role", "sb_secret_", "SUPABASE_SERVICE", "localStorage",
                    "sessionStorage", "document.cookie", "X-CSRF-Token", "innerHTML", "user_id"):
            self.assertNotIn(bad, HTML + JS)
        for code in ("401", "403", "404", "422", "429"):
            self.assertIn("status === " + code, JS)
        for st in ("new", "contacted", "qualified", "closed"):
            self.assertIn(st, JS)
        for word in ("GitHub", "Supabase", "Issue", "Agent", "MOCK"):
            self.assertNotIn(word, HTML + JS)
        self.assertNotRegex(JS, r"(?i)(fake|demo|sample)(data|Leads|List)")

    def test_site_comes_from_query_and_lead_is_validated(self):
        self.assertIn('URLSearchParams(window.location.search)', JS)
        self.assertIn("UUID_RE", JS)
        self.assertIn("encodeURIComponent(state.siteId)", JS)
        self.assertIn("encodeURIComponent(lead.id)", JS)
        self.assertIn("textContent", JS)
        self.assertIn("showError", JS)

    def test_dashboard_links_to_leads_page(self):
        self.assertIn("leads.html?id=", DASH)
        self.assertIn("سرنخ‌ها", DASH)


if __name__ == "__main__":
    unittest.main()
