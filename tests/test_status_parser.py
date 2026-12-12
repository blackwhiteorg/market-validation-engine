import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))

from publish_agent_tasks import status_of  # noqa: E402


class StatusParserTests(unittest.TestCase):
    def test_plain_status_is_supported(self):
        self.assertEqual(status_of("STATUS: completed"), "completed")

    def test_bold_markdown_status_is_supported(self):
        self.assertEqual(status_of("**STATUS:** completed"), "completed")

    def test_bold_markdown_status_in_a_list_is_supported(self):
        self.assertEqual(status_of("- **STATUS:** completed"), "completed")

    def test_partial_and_blocked_are_preserved(self):
        self.assertEqual(status_of("- **STATUS:** partial"), "partial")
        self.assertEqual(status_of("STATUS: blocked"), "blocked")

    def test_missing_status_defaults_to_partial(self):
        self.assertEqual(status_of("No outcome stated."), "partial")


if __name__ == "__main__":
    unittest.main()
