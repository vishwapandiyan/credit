"""
Convert part of a synthetic document set to Excel and PDF, so one case
exercises every ingestion path the desk supports.

Run:
    python msme_underwriting_test_inputs/_convert_to_multimodal.py

Produces, per target folder:
    01_bank_statement.csv     CSV    (left as-is)   -> parse_bank_csv
    02_gst_returns.xlsx       Excel  (converted)    -> parse_excel_document
    03_itr_financials.json    JSON   (left as-is)   -> parse_json_document
    04_sales_invoices.pdf     PDF    (converted)    -> _vision_extract
    05_debt_schedule.xlsx     Excel  (converted)    -> parse_excel_document
    06_receipts.pdf           PDF    (converted)    -> _vision_extract

and deletes the JSON originals of the four it converted.

Why this split and not another
------------------------------
The allocation is driven by how msme/agent_document.py actually parses each
format, not by which file looked convenient:

* The two *registers* (invoices, receipts) become PDFs. They must not become
  Excel: `_looks_like_transaction_table` inspects the first three rows for a
  date in column one, so a register exported as a sheet is read as a bank
  transaction ledger. Its rows would then be counted as bank credits and the
  reconciliation would double-count every receipt.

* The two *summaries* (GST, debt schedule) become Excel label/value sheets,
  which `_build_fields_sheet` resolves through the deterministic alias table —
  no model involved, so the figures cannot drift. The GST sheet deliberately
  carries a "Taxable turnover" row because `gst_turnover` is the signal
  `_infer_fields_sheet_document_type` uses to classify a sheet as a GST
  return, which is what satisfies the policy's required_documents.

* The ITR financials stay JSON. It is the load-bearing document — operating
  cash flow, debt service, and the whole balance sheet come from it — and the
  structured path is the only one that resolves nested
  `balance_sheet.assets.current_assets.total` deterministically. It also has
  to stay classified `itr`, and an Excel fields sheet can only come back as
  `financial_statement` or `gst_return`.

* The bank statement stays CSV. Statement coverage and DSCR computability
  depend on every month parsing, so it keeps the exact path that is known to
  read all twelve.

The result still touches four different formats and both model-backed and
deterministic extraction, which is the point.
"""

from __future__ import annotations

import json
from pathlib import Path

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
        ws.append([label, value])
    ws.column_dimensions["A"].width = 46
    ws.column_dimensions["B"].width = 18
    wb.save(path)


def write_statement_pdf(
    path: Path, title: str, subtitle: str,
    sections: list[tuple[str, list[tuple[str, str]]]],
    footnotes: list[str] | None = None,
) -> None:
    """
    A labelled financial statement: title, then sections of (label, value)
    rows with the figure right-aligned.

    This is the shape the vision path is built for. `_vision_extract`'s prompt
    asks the model to map "a line item on the page" onto canonical keys
    (sales, current_assets, total_debt, debt_service, ...), so it reads a
    statement, not a register. A wide multi-column register of per-invoice
    rows comes back with no usable fields and — worse — flagged unreadable,
    which raises a hard blocker and halts the whole analysis at coverage.
    Registers therefore get summarised into line items here, and the
    per-row detail stays in the formats that parse deterministically.
    """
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


def convert_gst(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    summary = data.get("annual_summary") or {}
    recon = data.get("turnover_reconciliation") or {}
    monthly = data.get("monthly_returns") or []
    turnover = summary.get("taxable_turnover") or recon.get("gst_annual_turnover")

    rows: list[tuple[str, object]] = [
        # "Taxable turnover" maps to gst_turnover, which is what makes this
        # sheet classify as a GST return rather than a generic financial one.
        ("Taxable turnover", turnover),
        ("Sales", turnover),
        ("CGST", summary.get("cgst", 0)),
        ("SGST", summary.get("sgst", 0)),
        ("Gross invoice value", summary.get("gross_invoice_value") or turnover),
    ]
    if monthly:
        rows.append(("Returns filed (count)", len(monthly)))
    write_fields_xlsx(out, "GST summary", rows)


def convert_debt(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    recon = data.get("reconciliation") or {}
    facilities = data.get("facilities") or []

    rows: list[tuple[str, object]] = [
        ("Total debt", recon.get("total_outstanding_debt_inr")),
    ]
    # Facility lines use labels that carry no canonical alias on purpose: the
    # annual debt service figure here (1,072,000) includes working-capital
    # interest, while the ITR's DSCR figure (1,000,000) covers the term
    # facility only. Mapping both to `debt_service` would register as two
    # conflicting verified values for the same field and put the case into
    # conflict review over a difference that is a known scope distinction.
    for facility in facilities:
        name = (facility.get("facility_type") or facility.get("facility_id") or "Facility").replace("_", " ").title()
        rows.append((f"{name} - outstanding principal", facility.get("outstanding_principal")))
        rows.append((f"{name} - sanctioned limit", facility.get("sanctioned_amount")))
        rows.append((f"{name} - annual servicing", facility.get("annual_debt_service")))
    rows.append(("Memo - annual principal and interest due (all facilities)",
                 recon.get("annual_principal_and_interest_due_inr")))
    write_fields_xlsx(out, "Debt schedule", rows)


def convert_invoices(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    invoices = data.get("invoices") or []
    totals = data.get("totals") or {}
    taxable = totals.get("taxable_value", 0)
    gross = totals.get("gross_amount", 0)

    # Figures chosen so every canonical key this page yields already agrees
    # with another document in the set. A second, *different* verified value
    # for the same key would land in case["conflicts"] and send the file to
    # conflict review over nothing.
    write_statement_pdf(
        out,
        "Sales Register Summary (Synthetic)",
        f"{data.get('period_start', '')} to {data.get('period_end', '')} · INR · synthetic test data",
        [
            ("Turnover", [
                ("Sales", money(taxable)),
                ("GST turnover", money(taxable)),
                ("Gross invoice value", money(gross)),
            ]),
            ("Register", [
                ("Number of invoices raised", str(totals.get("invoice_count", len(invoices)))),
                ("Average invoice value", money(taxable / len(invoices)) if invoices else "0"),
                ("First invoice", invoices[0].get("invoice_number", "") if invoices else ""),
                ("Last invoice", invoices[-1].get("invoice_number", "") if invoices else ""),
            ]),
        ],
        ["All invoices are raised monthly and settled in full within the same month."],
    )


def convert_receipts(src: Path, out: Path) -> None:
    data = json.loads(src.read_text())
    receipts = data.get("receipts") or []
    totals = data.get("totals") or {}
    unmatched = data.get("unmatched_bank_credits") or []
    collected = totals.get("receipt_total", 0)

    rows = [
        ("Collections against invoices", money(collected)),
        ("Invoice gross total", money(totals.get("invoice_gross_total", 0))),
        ("Difference", money(totals.get("difference", 0))),
        ("Number of receipts", str(len(receipts))),
    ]
    exceptions = [
        (f"Unmatched bank credit {item.get('reference', '')} dated {item.get('date', '')}",
         money(item.get("amount", 0)))
        for item in unmatched
    ]

    write_statement_pdf(
        out,
        "Receipt Register Summary (Synthetic)",
        f"{data.get('period_start', '')} to {data.get('period_end', '')} · INR · synthetic test data",
        [("Collections", rows)] + ([("Exceptions", exceptions)] if exceptions else []),
        [
            "Each unmatched credit above has no invoice or receipt reference and requires",
            "source evidence before it can be treated as sales.",
        ],
    )


#: (glob for the source JSON, output filename, converter)
PLAN = [
    ("*gst_return*.json", "02_gst_returns.xlsx", convert_gst),
    ("*sales_invoices*.json", "04_sales_invoices.pdf", convert_invoices),
    ("*debt_schedule*.json", "05_debt_schedule.xlsx", convert_debt),
    ("*receipts*.json", "06_receipts.pdf", convert_receipts),
]


def convert_folder(folder: Path) -> None:
    if not folder.is_dir():
        print(f"skip {folder} (not found)")
        return
    print(f"\n{folder.name}/")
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
        matches = numbered
        out = folder / out_name
        converter(src, out)
        src.unlink()
        print(f"  {src.name}  ->  {out.name}  ({out.stat().st_size:,} bytes, original deleted)")
        for extra in matches[1:]:
            print(f"    (left alone: {extra.name})")


def main() -> None:
    for name in ("trailing_12m", "good"):
        convert_folder(ROOT / name)
    print("\nFormats now exercised: CSV, Excel, PDF, JSON.")


if __name__ == "__main__":
    main()
