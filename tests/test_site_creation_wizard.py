"""Offline tests for site-creation wizard (#354)."""
import subprocess, unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

class SiteCreationWizardTests(unittest.TestCase):
    def test_wizard(self):
        r = subprocess.run(["node", "--test", str(ROOT / "tests" / "site-creation-wizard.test.mjs")],
                           cwd=ROOT, text=True, capture_output=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

if __name__ == "__main__":
    unittest.main()
