"""
Convert part of a synthetic document set to Excel and PDF, so one case
exercises every ingestion path the desk supports.

Run:
    python msme_underwriting_test_inputs/_convert_to_multimodal.py

Produces, per target folder:
    01_bank_statement.xlsx    Excel  (converted)    -> parse_excel_document (table)
    02_gst_returns.xlsx       Excel  (converted)    -> parse_excel_document (fields)
    03_itr_financials.json    JSON   (left as-is)   -> parse_json_document
    04_sales_invoices.pdf     PDF    (converted)    -> _vision_extract
    05_debt_schedule.pdf      PDF    (converted)    -> _vision_extract
    06_receipts.json          JSON   (left as-is)   -> parse_json_document

The JSON original of each converted file is deleted, but only after the new
file has been proved to extract (see "Verification" below).

Why this split and not another
------------------------------
Driven by how msme/agent_document.py actually parses each format, not by which
file looked convenient:

* The two *registers* (invoices, receipts) become PDFs. They must not become
  Excel: `_looks_like_transaction_table` inspects the first three rows for a
  date in column one, so a register exported as a sheet is read as a bank
  transaction ledger. Its rows would be counted as bank credits and the
  reconciliation would double-count every receipt.

  They are written as labelled *summary statements*, not wide tables. The
  vision prompt asks the model to map labelled line items onto canonical keys,
  so it reads a statement; a multi-column register comes back with no usable
  fields and flagged unreadable, which raises a hard blocker and halts the
  analysis at coverage.

* The two *summaries* (GST, debt schedule) become Excel label/value sheets,
  which `_build_fields_sheet` resolves through the deterministic alias table —
  no model involved, so the figures cannot drift. The GST sheet deliberately
  carries a "Taxable turnover" row because `gst_turnover` is the signal
  `_infer_fields_sheet_document_type` uses to classify a sheet as a GST
  return, which is what satisfies the policy's required_documents.

* The ITR financials stay JSON. It is load-bearing — operating cash flow, debt
  service and the whole balance sheet come from it — and the structured path is
  the only one that resolves nested
  `balance_sheet.assets.current_assets.total` deterministically. It also has to
  stay classified `itr`, and an Excel fields sheet can only come back as
  `financial_statement` or `gst_return`.

* The bank statement stays CSV. Statement coverage and DSCR computability
  depend on every month parsing.

Source shapes differ between folders
------------------------------------
`good/` and `trailing_12m/` use different key names for the same facts —
`annual_reconciliation.gstr1_taxable_turnover_inr` versus
`annual_summary.taxable_turnover`, `invoice_total` versus `gross_amount`,
`receipt_total_inr` versus `receipt_total`. Values are therefore resolved
through candidate path lists rather than single keys. The first version of this
script read only the `trailing_12m` names and silently wrote a sheet full of
blanks for `good/`, which the desk then reported as "Unreadable document:
02_gst_returns.xlsx".

Verification
------------
Every generated file is run through the real extractor before its source JSON
is deleted, and must come back readable with at least one usable field. A
fixture that does not parse is worse than no fixture, and a converter that
cannot prove its own output is just moving the failure downstream.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

# Verification imports the desk's own extractors, so the project root has to be
# importable however this script is invoked.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

# The PDF check calls Gemini Vision, which needs the key from .env. Without
# this the verifier reports every PDF as unreadable with reason
# "GEMINI_API_KEY is not configured" — a false failure that looks exactly like
# a badly laid out page.
try:
    from dotenv import load_dotenv
    load_dotenv(Path(__file__).resolve().parents[1] / ".env")
except ImportError:
    pass

import openpyxl
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import cm
from reportlab.pdfgen import canvas

ROOT = Path(__file__).resolve().parent


def money(value) -> str:
    try:
        return f"{int(round(float(value))):,}"
    except (TypeError, ValueError):
        return str(value)


def pick(data: dict, *paths: str, default=None):
    """First value found at any of the dotted candidate paths."""
    for path in paths:
        node = data
        for part in path.split("."):
            if isinstance(node, list):
                node = node[int(part)] if part.isdigit() and int(part) < len(node) else None
            elif isinstance(node, dict):
                node = node.get(part)
            else:
                node = None
            if node is None:
                break
        if node is not None:
            return node
    return default


def pick_row(row: dict, *names: str, default=None):
    for name in names:
        if row.get(name) is not None:
            return row[name]
    return default


# ---------------------------------------------------------------------------
# Writers
# ---------------------------------------------------------------------------


def write_fields_xlsx(path: Path, title: str, rows: list[tuple[str, object]]) -> None:
    """A two-column label/value sheet, the shape _build_fields_sheet reads."""
    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = title[:31]
    ws.append(["Particulars", "Amount (INR)"])
    ws["A1"].font = openpyxl.styles.Font(bold=True)
    ws["B1"].font = openpyxl.styles.Font(bold=True)
    for label, value in rows:
        if value is None:
            continue  # a blank row contributes no field and only adds noise
        ws.append([label, value])
    ws.column_dimensions["A"].width = 46
    ws.column_dimensions["B"].width = 18
    wb.save(path)


def write_statement_pdf(
    path: Path, title: str, subtitle: str,
    sections: list[tuple[str, list[tuple[str, str]]]],
    footnotes: list[str] | None = None,
) -> None:
    """A labelled financial statement: title, then sections of (label, value)."""
    c = canvas.Canvas(str(path), pagesize=A4)
    width, height = A4
    left = 2 * cm
    y = height - 2 * cm

    c.setFont("Helvetica-Bold", 14)
    c.drawString(left, y, title)
    y -= 0.6 * cm
    c.setFont("Helvetica", 9)
    c.setFillColor(colors.grey)
    c.drawString(left, y, subtitle)
    c.setFillColor(colors.black)
    y -= 1.0 * cm

    for section_title, rows in sections:
        if y < 3 * cm:
            c.showPage()
            y = height - 2 * cm
        c.setFont("Helvetica-Bold", 11)
        c.drawString(left, y, section_title)
        y -= 0.2 * cm
        c.line(left, y, width - 2 * cm, y)
        y -= 0.55 * cm
        c.setFont("Helvetica", 10)
        for label, value in rows:
            if y < 2.2 * cm:
                c.showPage()
                y = height - 2 * cm
                c.setFont("Helvetica", 10)
            c.drawString(left + 0.3 * cm, y, str(label))
            c.drawRightString(width - 2 * cm, y, str(value))
            y -= 0.52 * cm
        y -= 0.35 * cm

    for note in footnotes or []:
        if y < 2 * cm:
            c.showPage()
            y = height - 2 * cm
        c.setFont("Helvetica-Oblique", 8.5)
        c.setFillColor(colors.grey)
        c.drawString(left, y, note)
        c.setFillColor(colors.black)
        y -= 0.45 * cm

    c.save()


# ---------------------------------------------------------------------------
# Conversions
# ---------------------------------------------------------------------------


def convert_bank_statement(src: Path, out: Path) -> None:
    """
    Bank statement CSV -> Excel, keeping the transaction-table shape.

    `parse_excel_document` detects a bank header with the very same
    `_looks_like_bank_csv_header` heuristic `parse_bank_csv` uses and builds
    the identical transaction/field structure, so an Excel statement is
    handled exactly like a CSV one by reconciliation, balance-continuity
    validation and cam_explainability. This is the one Excel conversion that
    is safe to apply to a load-bearing document.
    """
    import csv as _csv

    with src.open(newline="") as handle:
        rows = [row for row in _csv.reader(handle) if any(cell.strip() for cell in row)]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Statement"
    for index, row in enumerate(rows):
        # Numeric columns are written as numbers so the sheet reads like a
        # real export rather than text-formatted digits.
        if index == 0:
            ws.append(row)
            continue
        out_row = []
        for cell in row:
            text = cell.strip()
            try:
                out_row.append(float(text) if text not in {"", "-"} else None)
            except ValueError:
                out_row.append(text)
        ws.append(out_row)
    for column, width in zip("ABCDEFG", (16, 40, 20, 14, 14, 20, 40)):
        ws.column_dimensions[column].width = width
    wb.save(out)


def convert_debt_pdf(src: Path, out: Path) -> None:
    """
    Debt schedule -> labelled statement PDF.

    "Total debt" is in the vision prompt's canonical key list and its value
    agrees with the ITR balance sheet, so the page yields a usable field
    without introducing a conflicting second value for anything.
    """
    data = json.loads(src.read_text())
    facilities = data.get("facilities") or []

    total_debt = pick(
        data,
        "reconciliation.total_outstanding_debt_inr",
        "reconciliation.total_outstanding_debt",
        "totals.total_outstanding_debt_inr",
    )
    if total_debt is None and facilities:
        total_debt = sum(float(f.get("outstanding_principal") or 0) for f in facilities)
    service_memo = pick(
        data,
        "reconciliation.annual_principal_and_interest_due_inr",
        "reconciliation.annual_debt_service_inr",
    )

    facility_rows = []
    for facility in facilities:
        name = str(
            pick_row(facility, "facility_type", "facility_id", default="Facility")
        ).replace("_", " ").title()
        facility_rows.append((f"{name} outstanding principal", money(facility.get("outstanding_principal"))))
        facility_rows.append((f"{name} sanctioned limit", money(facility.get("sanctioned_amount"))))
        facility_rows.append((f"{name} annual servicing", money(facility.get("annual_debt_service"))))

    write_statement_pdf(
        out,
        "Debt Schedule (Synthetic)",
        f"As at {pick(data, 'as_of_date', default='')} · INR · synthetic test data",
        [
            ("Borrowings", [("Total debt", money(total_debt))]),
            ("Facilities", facility_rows),
        ],
        [
            f"Memo: annual principal and interest due across all facilities {money(service_memo)}.",
            "The DSCR figure in the financial statement covers the term facility only.",
        ],
    )


def convert_gst(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())

    turnover = pick(
        data,
        "annual_summary.taxable_turnover",
        "turnover_reconciliation.gst_annual_turnover",
        "annual_reconciliation.gstr1_taxable_turnover_inr",
        "annual_reconciliation.gstr3b_taxable_turnover_inr",
        "annual_reconciliation.invoice_register_taxable_turnover_inr",
        "filings.0.outward_supplies.total_taxable_value",
        "filings.1.outward_supplies_taxable_value",
    )
    cgst = pick(data, "annual_summary.cgst", "filings.0.outward_supplies.cgst",
                "filings.1.output_tax.cgst", default=0)
    sgst = pick(data, "annual_summary.sgst", "filings.0.outward_supplies.sgst",
                "filings.1.output_tax.sgst", default=0)
    gross = pick(data, "annual_summary.gross_invoice_value")
    if gross is None and turnover is not None:
        gross = float(turnover) + float(cgst or 0) + float(sgst or 0)

    rows: list[tuple[str, object]] = [
        # "Taxable turnover" maps to gst_turnover, which is what makes this
        # sheet classify as a GST return rather than a generic financial one.
        ("Taxable turnover", turnover),
        ("Sales", turnover),
        ("CGST", cgst),
        ("SGST", sgst),
        ("Gross invoice value", gross),
    ]
    filings = data.get("filings") or data.get("monthly_returns") or []
    if filings:
        rows.append(("Returns filed (count)", len(filings)))
    write_fields_xlsx(out, "GST summary", rows)


def convert_debt(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    facilities = data.get("facilities") or []

    total_debt = pick(
        data,
        "reconciliation.total_outstanding_debt_inr",
        "reconciliation.total_outstanding_debt",
        "totals.total_outstanding_debt_inr",
    )
    if total_debt is None and facilities:
        total_debt = sum(float(f.get("outstanding_principal") or 0) for f in facilities)

    service_memo = pick(
        data,
        "reconciliation.annual_principal_and_interest_due_inr",
        "reconciliation.annual_debt_service_inr",
    )

    rows: list[tuple[str, object]] = [("Total debt", total_debt)]
    # Facility lines use labels that carry no canonical alias on purpose: the
    # all-facilities servicing figure here includes working-capital interest,
    # while the ITR's DSCR figure covers the term facility only. Mapping both
    # to `debt_service` would register as two conflicting verified values for
    # the same field and push the case into conflict review over a difference
    # that is a known scope distinction.
    for facility in facilities:
        name = str(
            pick_row(facility, "facility_type", "facility_id", default="Facility")
        ).replace("_", " ").title()
        rows.append((f"{name} - outstanding principal", facility.get("outstanding_principal")))
        rows.append((f"{name} - sanctioned limit", facility.get("sanctioned_amount")))
        rows.append((f"{name} - annual servicing", facility.get("annual_debt_service")))
    rows.append(("Memo - annual principal and interest due (all facilities)", service_memo))
    write_fields_xlsx(out, "Debt schedule", rows)


def convert_invoices(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    invoices = data.get("invoices") or []
    totals = data.get("totals") or {}

    taxable = pick_row(totals, "taxable_value", "total_taxable_value")
    if taxable is None:
        taxable = sum(float(pick_row(i, "taxable_value", default=0)) for i in invoices)
    gross = pick_row(totals, "gross_amount", "invoice_total", "total_invoice_value")
    if gross is None:
        gross = sum(float(pick_row(i, "gross_amount", "invoice_total", default=0)) for i in invoices)

    def ref(inv: dict) -> str:
        return str(pick_row(inv, "invoice_number", "invoice_id", default=""))

    # Figures chosen so every canonical key this page yields already agrees
    # with another document in the set. A second, *different* verified value
    # for the same key would land in case["conflicts"] and send the file to
    # conflict review over nothing.
    write_statement_pdf(
        out,
        "Sales Register Summary (Synthetic)",
        f"{pick(data, 'period_start', 'financial_year', default='')} to "
        f"{pick(data, 'period_end', default='')} · INR · synthetic test data".replace(" to  ·", " ·"),
        [
            ("Turnover", [
                ("Sales", money(taxable)),
                ("GST turnover", money(taxable)),
                ("Gross invoice value", money(gross)),
            ]),
            ("Register", [
                ("Number of invoices raised", str(pick_row(totals, "invoice_count", default=len(invoices)))),
                ("Average invoice value", money(float(taxable) / len(invoices)) if invoices else "0"),
                ("First invoice", ref(invoices[0]) if invoices else ""),
                ("Last invoice", ref(invoices[-1]) if invoices else ""),
            ]),
        ],
        ["Invoices are settled in full within the period; see the receipt register."],
    )


def convert_receipts(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    receipts = data.get("receipts") or []
    totals = data.get("totals") or {}

    collected = pick_row(totals, "receipt_total", "receipt_total_inr")
    if collected is None:
        collected = sum(float(pick_row(r, "amount", "amount_inr", default=0)) for r in receipts)
    invoice_total = pick_row(totals, "invoice_gross_total", "invoice_total_inr", "invoice_total", default=collected)
    difference = pick_row(totals, "difference", "difference_inr", default=0)

    unmatched = data.get("unmatched_bank_credits")
    if unmatched is None:
        single = data.get("unmatched_bank_credit_test_case")
        unmatched = [single] if single else []

    exceptions = []
    for item in unmatched:
        reference = pick_row(item, "reference", "bank_reference", default="")
        amount = pick_row(item, "amount", "amount_inr", default=0)
        exceptions.append((
            f"Unmatched bank credit {reference} dated {item.get('date', '')}",
            money(amount),
        ))

    write_statement_pdf(
        out,
        "Receipt Register Summary (Synthetic)",
        f"{pick(data, 'period_start', default='')} to {pick(data, 'period_end', default='')} "
        f"· INR · synthetic test data".replace(" to  ·", "·"),
        [
            ("Collections", [
                ("Collections against invoices", money(collected)),
                ("Invoice gross total", money(invoice_total)),
                ("Difference", money(difference)),
                ("Number of receipts", str(len(receipts))),
            ]),
        ] + ([("Exceptions", exceptions)] if exceptions else []),
        [
            "Each unmatched credit above has no invoice or receipt reference and requires",
            "source evidence before it can be treated as sales.",
        ],
    )


#: (glob for the source JSON, output filename, converter)
# Two Excel, two PDF. The receipt register stays JSON on purpose: it carries
# no figure that maps to a canonical field in either the Excel alias table or
# the vision key list, so every attempt to convert it produced a file that
# parsed but yielded nothing. Converting the bank statement to Excel instead
# exercises the transaction-table path, which together with the GST fields
# sheet covers both shapes parse_excel_document understands.
PLAN = [
    ("0?_bank_statement*.csv", "01_bank_statement.xlsx", convert_bank_statement),
    ("*gst_return*.json", "02_gst_returns.xlsx", convert_gst),
    ("*sales_invoices*.json", "04_sales_invoices.pdf", convert_invoices),
    ("*debt_schedule*.json", "05_debt_schedule.pdf", convert_debt_pdf),
]


# ---------------------------------------------------------------------------
# Verification
# ---------------------------------------------------------------------------


def verify(path: Path) -> tuple[bool, str]:
    """
    Run a generated file through the desk's real extractor.

    Deterministic formats are checked in-process. PDFs go through the vision
    path, which costs one model call per file — worth it, because an
    unreadable PDF raises a hard blocker that halts the whole analysis at
    coverage, and discovering that during a demo is the thing this guards
    against.
    """
    from msme.agent_document import parse_excel_document, parse_json_document

    suffix = path.suffix.lower()
    try:
        if suffix in {".xlsx", ".xls"}:
            result = parse_excel_document(path, "verify", "2024-04-01", "2026-09-30")
        elif suffix == ".json":
            result = parse_json_document(path, "verify", "2024-04-01", "2026-09-30")
        elif suffix == ".pdf":
            from msme.agent_document import _vision_extract
            # Signature is (path, document_id, filename_hint, period_start,
            # period_end) — the hint matters, it is how the model is told what
            # kind of document to expect.
            result = _vision_extract(path, "verify", path.name, "2024-04-01", "2026-09-30")
        else:
            return True, "not verified (format left as-is)"
    except Exception as exc:
        return False, f"extractor raised {exc.__class__.__name__}: {exc}"

    fields = result.get("fields") or []
    if not result.get("readable", False):
        return False, f"unreadable: {result.get('extraction_notes') or result.get('reason') or 'no reason given'}"
    if not fields:
        return False, "readable but produced no usable fields"
    return True, f"{result.get('document_type')}, {len(fields)} field(s)"


def convert_folder(folder: Path) -> int:
    if not folder.is_dir():
        print(f"skip {folder} (not found)")
        return 0
    print(f"\n{folder.name}/")
    failures = 0
    for pattern, out_name, converter in PLAN:
        matches = sorted(
            p for p in folder.glob(pattern)
            if p.is_file() and not p.name.startswith("_")
        )
        if not matches:
            print(f"  - no match for {pattern}")
            continue
        # Prefer the numbered file in the documented upload order. Some folders
        # also carry loose, unnumbered copies (gst_return.json next to
        # 02_gst_returns_FY2024-25.json); converting one of those and deleting
        # it would quietly remove a file the numbered set does not replace.
        numbered = [p for p in matches if p.name[:1].isdigit()]
        if not numbered:
            print(f"  - skipped {pattern}: no numbered file, only {[p.name for p in matches]}")
            continue

        src = numbered[0]
        out = folder / out_name
        converter(src, out)

        ok, detail = verify(out)
        if not ok:
            # Leave the source JSON in place. A set that still parses is far
            # better than a set with a hole in it.
            print(f"  ! {src.name} -> {out.name} FAILED: {detail}")
            print(f"    source kept; remove {out.name} or fix the converter")
            failures += 1
            continue

        src.unlink()
        print(f"  {src.name}  ->  {out.name}  ({out.stat().st_size:,} bytes; {detail}; original deleted)")
    return failures


def main() -> None:
    failures = 0
    for name in ("trailing_12m", "good"):
        failures += convert_folder(ROOT / name)
    print("\nFormats now exercised: CSV, Excel, PDF, JSON.")
    if failures:
        raise SystemExit(f"{failures} file(s) failed verification — see above")


if __name__ == "__main__":
    main()
