"""Offline tests for request center panel (#355)."""
import subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class RequestCenterTests(unittest.TestCase):
    def test_js_suite(self):
        r = subprocess.run(["node", "--test", str(ROOT / "tests" / "request-center.test.mjs")],
                           cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

if __name__ == "__main__":
    unittest.main()
