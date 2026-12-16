"""Live wiring tests for request center panel (#438)."""
import subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class RequestCenterLiveTests(unittest.TestCase):
    def test_js_live_and_browser_suite(self):
        r = subprocess.run(["node", "--test", str(ROOT / "tests" / "request-center-live.test.mjs"),
                            str(ROOT / "tests" / "request-center-browser.test.cjs")],
                           cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

if __name__ == "__main__":
    unittest.main()
