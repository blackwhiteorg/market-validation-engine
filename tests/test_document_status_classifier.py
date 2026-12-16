"""Unit tests for the document status classifier (task #199, fix #191).

Covers detect_type, detect_year and validate_items in
docs/prototype-document-status/extract_missing_items.py.

All fixtures are offline: the five public IRS form templates are rebuilt as
small text-stream PDFs with the same revision markers, so no network call or
downloaded file is needed. Names, amounts and account numbers are invented.
"""

import contextlib
import io
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "docs" / "prototype-document-status"))

import extract_missing_items as emi  # noqa: E402

# The five public IRS form templates already measured in the #191 report.
# Each entry: PDF text lines (title, revision marker), expected type and year.
PUBLIC_FORMS = {
    "fw2.pdf": {
        "lines": ["Form W-2 2026", "Wage and Tax Statement",
                  "Created 11/17/26", "Box 1 Wages, tips, other compensation"],
        "type": "w2",
        "year": 2026,
    },
    "f1099int.pdf": {
        "lines": ["Form 1099-INT", "Interest Income",
                  "Rev. January 2024", "Box 1 Interest income"],
        "type": "form_1099_int",
        "year": 2024,
    },
    "f1098.pdf": {
        "lines": ["Form 1098", "Mortgage Interest Statement",
                  "Rev. April 2025", "Box 1 Mortgage interest received"],
        "type": "form_1098",
        "year": 2025,
    },
    "f1099msc.pdf": {
        "lines": ["Form 1099-MISC", "Miscellaneous Information",
                  "Rev. December 2026", "Box 1 Rents"],
        "type": "form_1099_misc",
        "year": 2026,
    },
    "f1099div.pdf": {
        "lines": ["Form 1099-DIV", "Dividends and Distributions",
                  "Rev. January 2024", "Box 1a Total ordinary dividends"],
        "type": "form_1099_div",
        "year": 2024,
    },
}

# A blank form with no revision marker and no period phrase. The amount looks
# like a year but is only a number: the year must stay unknown.
BLANK_FORM_TEXT = ("Form W-2 Wage and Tax Statement "
                   "Box 1 Wages, tips, other compensation 2024.00")

# items.json shape used by the sample set; valid unless a test breaks it.
VALID_ITEMS = {
    "client": "Alpha Demo LLC (fictional)",
    "period": "FY2024",
    "items": [
        {"id": "bank_stmt_2024", "type": "bank_statement", "year": 2024,
         "label": "Bank statement 2024"},
        {"id": "w2_2024", "type": "w2", "year": 2024, "label": "Form W-2 2024"},
    ],
}


class DetectYearTests(unittest.TestCase):
    def test_revision_marker_sets_year_for_public_forms(self):
        for name, form in PUBLIC_FORMS.items():
            with self.subTest(form=name):
                text = " ".join(form["lines"])
                self.assertEqual(emi.detect_year(name, text), form["year"])

    def test_creation_date_is_used_when_no_revision_marker(self):
        self.assertEqual(emi.detect_year("fw2.pdf", "Created 11/17/26"), 2026)

    def test_period_phrase_sets_year(self):
        self.assertEqual(emi.detect_year("x.pdf", "Statement period 2024"), 2024)
        self.assertEqual(emi.detect_year("x.pdf", "Tax year 2024"), 2024)
        self.assertEqual(emi.detect_year("x.pdf", "For the year 2024"), 2024)

    def test_year_in_filename_is_last_resort(self):
        self.assertEqual(emi.detect_year("scan-2024.pdf", "no period here"), 2024)

    def test_blank_form_without_anchor_has_no_guessed_year(self):
        self.assertIsNone(emi.detect_year("blank-w2.pdf", BLANK_FORM_TEXT))


class DetectTypeTests(unittest.TestCase):
    def test_public_forms_get_their_own_type(self):
        for name, form in PUBLIC_FORMS.items():
            with self.subTest(form=name):
                text = " ".join(form["lines"])
                self.assertEqual(emi.detect_type(name, text), form["type"])

    def test_generic_words_alone_do_not_claim_a_type(self):
        # "bank" and "balance" are weak cues: alone they must not decide.
        self.assertIsNone(emi.detect_type("notes.pdf", "bank balance report"))

    def test_new_types_do_not_steal_a_bank_statement(self):
        text = "Chase Bank Statement Statement period 2024"
        self.assertEqual(emi.detect_type("2024-12-bank-statement.pdf", text),
                         "bank_statement")


class InspectDocumentTests(unittest.TestCase):
    """End-to-end over locally built PDFs: reader plus classifier."""

    def test_five_public_forms_are_read_from_pdf(self):
        with tempfile.TemporaryDirectory() as tmp:
            for name, form in PUBLIC_FORMS.items():
                path = str(Path(tmp) / name)
                emi.write_pdf(path, form["lines"])
                doc = emi.inspect_document(path)
                with self.subTest(form=name):
                    self.assertEqual(doc["type"], form["type"])
                    self.assertEqual(doc["year"], form["year"])
                    self.assertEqual(doc["note"], "")

    def test_file_without_text_is_flagged_unreadable(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "scan-0001.jpg"
            path.write_bytes(b"\xff\xd8\xff\xe0 placeholder, no text\n\xff\xd9")
            doc = emi.inspect_document(str(path))
            self.assertEqual(doc["text"], "")
            self.assertIsNone(doc["type"])
            self.assertIsNone(doc["year"])
            self.assertTrue(doc["note"])


class ValidateItemsTests(unittest.TestCase):
    def test_valid_items_have_no_problems(self):
        self.assertEqual(emi.validate_items(VALID_ITEMS), [])

    def test_missing_id_is_reported(self):
        items = {"client": "X", "items": [{"type": "w2", "year": 2024,
                                           "label": "Form W-2"}]}
        self.assertIn("items[1]: id is required (string)",
                      emi.validate_items(items))

    def test_wrong_key_name_is_reported(self):
        items = {"client": "X", "items": [
            {"id": "a", "doc_type": "w2", "year": 2024, "label": "Form W-2"}]}
        problems = emi.validate_items(items)
        self.assertTrue(any(p.startswith("items[1]: type must be one of")
                            for p in problems), problems)

    def test_unknown_type_is_reported(self):
        items = {"client": "X", "items": [
            {"id": "a", "type": "receipt", "year": 2024, "label": "Receipt"}]}
        self.assertTrue(any(p.startswith("items[1]: type must be one of")
                            for p in emi.validate_items(items)))

    def test_non_integer_year_is_reported(self):
        items = {"client": "X", "items": [
            {"id": "a", "type": "w2", "year": "2024", "label": "Form W-2"}]}
        self.assertIn("items[1]: year is required (integer)",
                      emi.validate_items(items))

    def test_top_level_must_be_an_object(self):
        self.assertEqual(emi.validate_items([]),
                         ["top level must be an object"])

    def test_cli_rejects_items_json_with_wrong_key(self):
        import json
        bad = {"client": "X", "items": [
            {"id": "a", "doc_type": "w2", "year": 2024, "label": "Form W-2"}]}
        with tempfile.TemporaryDirectory() as tmp:
            items_path = Path(tmp) / "items.json"
            items_path.write_text(json.dumps(bad), encoding="utf-8")
            err = io.StringIO()
            with contextlib.redirect_stderr(err):
                rc = emi.main(["--items", str(items_path),
                               "--docs", tmp, "--out", tmp])
            self.assertEqual(rc, 2)
            self.assertIn("items.json is not valid", err.getvalue())


if __name__ == "__main__":
    unittest.main()
