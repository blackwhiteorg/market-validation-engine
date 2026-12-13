#!/usr/bin/env python3
"""Prototype: list received / missing / suspicious client documents.

Standard library only. Input: a requested-item list (JSON) and a folder of
documents (PDF with a simple text stream, or .txt). Output: a Markdown report
and machine-readable JSON. This is a prototype, not an OCR pipeline.

Usage:
  python3 extract_missing_items.py --samples
  python3 extract_missing_items.py --items items.json --docs samples --out out/
"""

import argparse
import json
import os
import re
import sys
import zlib

LIMITATIONS = [
    "Image-only PDFs and photos (JPG/PNG) are not read: no OCR is installed.",
    "Only PDFs with an uncompressed or FlateDecode (..) Tj text stream are read.",
    "Encrypted PDFs are skipped.",
    "Type and year come from filename and anchored text cues, not from layout.",
    "A 'received' result shows a file of the right type and period exists; it does not prove the content is complete.",
]

# --- keyword rules -------------------------------------------------------
TYPE_RULES = {
    "bank_statement": {
        "specific": ["bank statement", "account statement", "statement period",
                     "checking statement"],
        "weak": ["chase", "bank", "balance"],
    },
    "form_1099_int": {"specific": ["1099-int", "1099 int", "interest income"], "weak": []},
    "form_1099_div": {"specific": ["1099-div", "1099 div", "dividends and distributions"], "weak": []},
    "form_1099_misc": {"specific": ["1099-misc", "1099 misc", "miscellaneous information"], "weak": []},
    "form_1098": {"specific": ["form 1098", "1098 (mortgage", "mortgage interest statement"], "weak": ["mortgage interest"]},
    "w2": {"specific": ["form w-2", "w-2", "wage and tax statement"], "weak": []},
    "payroll_summary": {"specific": ["payroll summary", "payroll register", "gross wages"], "weak": []},
    "merchant_statement": {"specific": ["merchant statement", "payout summary", "stripe", "shopify payouts"], "weak": ["processor statement"]},
    "invoice": {"specific": ["invoice", "tax invoice", "bill to"], "weak": []},
}

YEAR_RE = re.compile(r"(?:^|[^0-9])(20[0-9]{2})(?:[^0-9]|$)")

MONTHS = ("january|february|march|april|may|june|july|august|september|"
          "october|november|december")
YEAR_ANCHORS = [
    re.compile(r"\brev\.?\s+(?:" + MONTHS + r")\s+(20[0-9]{2})", re.I),
    re.compile(r"\bcreated\s+[0-9]{1,2}/[0-9]{1,2}/([0-9]{2}|20[0-9]{2})", re.I),
    re.compile(r"\b(?:tax year|for the year|calendar year|fiscal year|"
               r"statement period|period ending|year ended|for year)\b[^0-9]{0,20}(20[0-9]{2})", re.I),
]

def detect_year(name, text):
    """Return the period year only when a phrase anchors it.

    Order: revision marker, creation date, period phrase, then a year in the
    filename. A blank form with no such anchor returns None on purpose, so the
    report says "not stated" instead of inventing a wrong year.
    """
    for anchor in YEAR_ANCHORS:
        match = anchor.search(text)
        if match:
            raw = match.group(1)
            return int(raw) if len(raw) == 4 else 2000 + int(raw)
    years = YEAR_RE.findall(name)
    if years:
        return int(years[0])
    return None

def detect_type(name, text):
    """Pick the type with the strongest evidence; require one specific cue."""
    hay = (name + " " + text).lower()
    best, best_score = None, 0
    for doc_type, cues in TYPE_RULES.items():
        specific = sum(1 for t in cues["specific"] if t in hay)
        if not specific:
            continue
        score = 3 * specific + sum(1 for t in cues["weak"] if t in hay)
        if score > best_score:
            best, best_score = doc_type, score
    return best

# --- minimal PDF reader/writer -------------------------------------------
def pdf_text(data: bytes) -> str:
    """Extract text from plain `(..) Tj` operators in PDF content streams."""
    out = []
    for m in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        body = m.group(1)
        if b"/FlateDecode" in data[max(0, m.start() - 300):m.start()]:
            try:
                body = zlib.decompress(body)
            except zlib.error:
                continue
        for s in re.finditer(rb"\((?:\\.|[^\\()])*\)\s*Tj", body):
            raw = s.group(0)
            raw = raw[raw.index(b"(") + 1:raw.rindex(b")")]
            out.append(unescape_pdf(raw).decode("latin-1"))
    return " ".join(out)

def unescape_pdf(raw: bytes) -> bytes:
    return (raw.replace(b"\\(", b"(").replace(b"\\)", b")")
               .replace(b"\\\\", b"\\").replace(b"\\n", b"\n"))

def write_pdf(path, lines):
    """Write a small, valid single-page PDF with one text line per entry."""
    esc = lambda s: s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    body = "BT /F1 12 Tf 60 780 Td 16 TL\n" + "".join(
        "(%s) Tj T*\n" % esc(l) for l in lines) + "ET"
    objs = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] "
        b"/Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
        b"<< /Length %d >>\nstream\n" % len(body) + body.encode("latin-1") + b"\nendstream",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    buf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for i, o in enumerate(objs, 1):
        offsets.append(len(buf))
        buf += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    xref = len(buf)
    buf += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1)
    for off in offsets:
        buf += b"%010d 00000 n \n" % off
    buf += (b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n"
            % (len(objs) + 1, xref))
    with open(path, "wb") as f:
        f.write(buf)

# --- sample set (all names and numbers are invented) ---------------------
SAMPLE_ITEMS = {
    "client": "Alpha Demo LLC (fictional)",
    "period": "FY2024",
    "items": [
        {"id": "bank_stmt_2024", "type": "bank_statement", "year": 2024,
         "label": "Bank statement 2024 (all 12 months)"},
        {"id": "form_1099_int_2024", "type": "form_1099_int", "year": 2024,
         "label": "Form 1099-INT 2024"},
        {"id": "payroll_summary_2024", "type": "payroll_summary", "year": 2024,
         "label": "Payroll summary 2024"},
        {"id": "merchant_statement_2024", "type": "merchant_statement", "year": 2024,
         "label": "Merchant payout statement 2024"},
        {"id": "invoice_2024_q4", "type": "invoice", "year": 2024,
         "label": "Q4 2024 sales invoices"},
    ],
}

SAMPLE_DOCS = [
    ("2024-12-bank-statement-chase.pdf", ["CHASE Bank Statement 2024",
                                          "Statement period 01/01/2024 - 12/31/2024",
                                          "Account: DEMO-0000", "Ending balance 12,345.67"]),
    ("1099-INT-2024.pdf", ["Form 1099-INT 2024", "Interest income 412.00",
                           "Payer: Demo Savings Bank"]),
    ("payroll-summary-2023.pdf", ["Payroll Summary 2023", "Gross wages 210,000.00",
                                  "Employees: 4"]),
    ("q4-invoice-scan.jpg", []),  # image: no OCR in this prototype
]

def build_samples(folder):
    os.makedirs(folder, exist_ok=True)
    with open(os.path.join(folder, "items.json"), "w", encoding="utf-8") as f:
        json.dump(SAMPLE_ITEMS, f, ensure_ascii=False, indent=2)
    for name, lines in SAMPLE_DOCS:
        path = os.path.join(folder, name)
        if name.endswith(".pdf"):
            write_pdf(path, lines)
        elif name.endswith(".jpg"):
            # a real JPEG header is not needed; the file is a stand-in placeholder
            with open(path, "wb") as f:
                f.write(b"\xff\xd8\xff\xe0 placeholder image, no text layer\n\xff\xd9")
    print("sample set written to %s" % folder)

# --- core comparison -----------------------------------------------------
def inspect_document(path):
    name = os.path.basename(path)
    ext = os.path.splitext(name)[1].lower()
    text, note = "", ""
    if ext == ".pdf":
        with open(path, "rb") as f:
            data = f.read()
        if b"/Encrypt" in data:
            note = "encrypted PDF, skipped"
        else:
            text = pdf_text(data)
            if not text.strip():
                note = "no text layer (likely a scan); needs OCR"
    elif ext in (".txt", ".md"):
        with open(path, encoding="utf-8", errors="replace") as f:
            text = f.read()
    else:
        note = "unsupported file type for text extraction (%s)" % ext
    doc_type = detect_type(name, text)
    year = detect_year(name, text)
    sidecar = path + ".extracted.json"
    if not text.strip() and os.path.exists(sidecar):
        with open(sidecar, encoding="utf-8") as f:
            side = json.load(f)
        text, note = side.get("text", ""), "text taken from sidecar file"
        doc_type = detect_type(name, text)
        year = detect_year(name, text)
    return {"file": name, "type": doc_type, "year": year, "text": text,
            "chars": len(text), "note": note}

def compare(items, docs):
    result = {"received": [], "missing": [], "suspicious": [], "unreadable": [],
              "unknown_type": []}
    for doc in docs:
        if not doc["text"].strip():
            result["unreadable"].append(doc)
        elif not doc["type"]:
            result["unknown_type"].append(doc)
    for item in items:
        pool = [d for d in docs if d["type"] == item["type"]]
        same = [d for d in pool if d["year"] == item["year"]]
        if same:
            for d in same:
                result["received"].append({"item": item, "doc": d})
        elif pool:
            for d in pool:
                reason = ("wrong year: file says %s, requested %s" % (d["year"], item["year"])
                          if d["year"] is not None else
                          "period year not stated in the document; cannot confirm")
                result["suspicious"].append({"item": item, "doc": d, "reason": reason})
        else:
            result["missing"].append(item)
    return result

def render_markdown(sample_items, docs, result):
    L = []
    L.append("# Document status: %s — %s" % (sample_items["client"], sample_items["period"]))
    L.append("")
    L.append("Generated by `extract_missing_items.py`. All data is fictional.")
    L.append("")
    L.append("## Summary")
    L.append("")
    L.append("| Status | Count |")
    L.append("|---|---|")
    L.append("| Received | %d |" % len(result["received"]))
    L.append("| Missing | %d |" % len(result["missing"]))
    L.append("| Suspicious | %d |" % len(result["suspicious"]))
    L.append("| Unreadable | %d |" % len(result["unreadable"]))
    L.append("| Unknown type | %d |" % len(result["unknown_type"]))
    L.append("")
    L.append("## Received")
    L.append("")
    for r in result["received"]:
        L.append("- %s ← `%s` (type=%s, year=%s)"
                 % (r["item"]["label"], r["doc"]["file"], r["doc"]["type"], r["doc"]["year"]))
    if not result["received"]:
        L.append("- none")
    L.append("")
    L.append("## Missing")
    L.append("")
    for i in result["missing"]:
        L.append("- %s (type=%s, year=%s)" % (i["label"], i["type"], i["year"]))
    if not result["missing"]:
        L.append("- none")
    L.append("")
    L.append("## Suspicious")
    L.append("")
    for s in result["suspicious"]:
        L.append("- %s ← `%s` — %s"
                 % (s["item"]["label"], s["doc"]["file"], s["reason"]))
    if not result["suspicious"]:
        L.append("- none")
    L.append("")
    L.append("## Files not read")
    L.append("")
    for d in result["unreadable"]:
        L.append("- `%s` — %s" % (d["file"], d["note"] or "no type detected"))
    if not result["unreadable"]:
        L.append("- none")
    L.append("")
    L.append("## Unknown type")
    L.append("")
    for d in result["unknown_type"]:
        L.append("- `%s` — text read (%d chars) but no type rule matched" % (d["file"], d["chars"]))
    if not result["unknown_type"]:
        L.append("- none")
    L.append("")
    L.append("## Files seen")
    L.append("")
    L.append("| File | Type | Year | Text chars | Note |")
    L.append("|---|---|---|---|---|")
    for d in docs:
        L.append("| `%s` | %s | %s | %d | %s |"
                 % (d["file"], d["type"] or "-", d["year"] or "-", d["chars"], d["note"] or "-"))
    L.append("")
    L.append("## Limitations")
    L.append("")
    for lim in LIMITATIONS:
        L.append("- " + lim)
    L.append("")
    return "\n".join(L)

def validate_items(sample_items):
    """Return a list of human-readable schema problems, empty when valid."""
    problems = []
    if not isinstance(sample_items, dict):
        return ["top level must be an object"]
    if not isinstance(sample_items.get("client"), str) or not sample_items.get("client"):
        problems.append("client must be a non-empty string")
    items = sample_items.get("items")
    if not isinstance(items, list) or not items:
        problems.append("items must be a non-empty list")
        return problems
    for index, item in enumerate(items, 1):
        where = "items[%d]" % index
        if not isinstance(item, dict):
            problems.append(where + " must be an object")
            continue
        if not isinstance(item.get("id"), str) or not item.get("id"):
            problems.append(where + ": id is required (string)")
        if not isinstance(item.get("type"), str) or item.get("type") not in TYPE_RULES:
            problems.append(where + ": type must be one of " + ", ".join(sorted(TYPE_RULES)))
        if not isinstance(item.get("year"), int):
            problems.append(where + ": year is required (integer)")
        if not isinstance(item.get("label"), str) or not item.get("label"):
            problems.append(where + ": label is required (string)")
    return problems

def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--samples", action="store_true", help="write the fictional sample set")
    ap.add_argument("--items")
    ap.add_argument("--docs")
    ap.add_argument("--out", default="out")
    args = ap.parse_args(argv)
    if args.samples:
        build_samples(os.path.join(args.out if args.out != "out" else ".", "samples"))
        return 0
    if not args.items or not args.docs:
        ap.error("--items and --docs are required")
    with open(args.items, encoding="utf-8") as f:
        sample_items = json.load(f)
    problems = validate_items(sample_items)
    if problems:
        sys.stderr.write("items.json is not valid:\n")
        for line in problems:
            sys.stderr.write("  - %s\n" % line)
        sys.stderr.write("Required per item: id (string), type (string), "
                         "year (integer), label (string).\n")
        return 2
    docs = [inspect_document(os.path.join(args.docs, n))
            for n in sorted(os.listdir(args.docs)) if n.lower() != "items.json"]
    result = compare(sample_items["items"], docs)
    os.makedirs(args.out, exist_ok=True)
    md = render_markdown(sample_items, docs, result)
    with open(os.path.join(args.out, "status-report.md"), "w", encoding="utf-8") as f:
        f.write(md)
    with open(os.path.join(args.out, "status-report.json"), "w", encoding="utf-8") as f:
        json.dump({"client": sample_items["client"],
                   "received": [{"item": r["item"]["id"], "file": r["doc"]["file"]}
                                for r in result["received"]],
                   "missing": [i["id"] for i in result["missing"]],
                   "suspicious": [{"item": s["item"]["id"], "file": s["doc"]["file"],
                                   "reason": s["reason"]} for s in result["suspicious"]],
                   "unreadable": [d["file"] for d in result["unreadable"]],
                   "unknown_type": [d["file"] for d in result["unknown_type"]]},
                  f, ensure_ascii=False, indent=2)
    print(md)
    return 0

if __name__ == "__main__":
    sys.exit(main())
