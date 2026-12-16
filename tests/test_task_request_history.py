"""Offline tests for task request/history API (#343)."""
import subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class TaskRequestHistoryTests(unittest.TestCase):
    def test_js_suite(self):
        r = subprocess.run(["node", "--test", str(ROOT / "tests" / "task-request-history.test.mjs")],
                           cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

if __name__ == "__main__":
    unittest.main()
