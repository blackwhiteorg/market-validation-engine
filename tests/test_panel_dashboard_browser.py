"""Browser verification tests for panel dashboard (#429)."""
import subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class PanelDashboardBrowserTests(unittest.TestCase):
    def test_browser_suite(self):
        r = subprocess.run(["node", "--test", str(ROOT / "tests" / "panel-dashboard-browser.test.cjs")],
                           cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

if __name__ == "__main__":
    unittest.main()
